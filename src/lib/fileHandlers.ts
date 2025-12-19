// src/lib/fileHandlers.ts

import { RawImage } from "@huggingface/transformers";
import { decode, decodeFrames } from "modern-gif";
import workerUrl from "modern-gif/worker?url";
import { FFmpeg } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";
import type { BackgroundRemovalResult, ImgProcUserOptions } from "../types";
import { removeBackground } from "./coreProcessor";
import {
  Output,
  WebMOutputFormat,
  BufferTarget,
  CanvasSource,
  QUALITY_VERY_HIGH,
  Input,
  ALL_FORMATS,
  CanvasSink,
  BlobSource,
} from "mediabunny";

let ffmpeg: FFmpeg | null = null;

const loadFFmpeg = async (): Promise<FFmpeg> => {
  if (ffmpeg) {
    return ffmpeg;
  }
  ffmpeg = new FFmpeg();
  const baseURL = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";
  await ffmpeg.load({
    coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, "application/wasm"),
  });
  return ffmpeg;
};

// 静止画像を処理
export const processImage = async (
  file: File,
  options: ImgProcUserOptions,
  signal: AbortSignal
): Promise<BackgroundRemovalResult> => {
  signal.throwIfAborted();

  const startTime = performance.now();

  const rawImage = await RawImage.fromBlob(file);
  const rgbaOut = await removeBackground(rawImage, options);

  const { width, height } = rgbaOut;
  const blob = await rgbaOut.toBlob("image/png");
  const transparentDataUrl = URL.createObjectURL(blob);

  return {
    blob,
    transparentDataUrl,
    width,
    height,
    inferenceMs: Math.round(performance.now() - startTime),
    type: "image",
  };
};

// Mediabunny初期化
const initMediabunnyOutput = async (
  width: number,
  height: number,
  fps: number
) => {
  // キャンバスを準備
  const recCanvas = document.createElement("canvas");
  recCanvas.width = width;
  recCanvas.height = height;
  const ctx = recCanvas.getContext("2d", { willReadFrequently: true })!;

  // 出力を準備
  const output = new Output({
    format: new WebMOutputFormat(),
    target: new BufferTarget(),
  });
  const source = new CanvasSource(recCanvas, {
    codec: "vp9",
    bitrate: QUALITY_VERY_HIGH,
    keyFrameInterval: 60,
    alpha: "keep",
  });
  output.addVideoTrack(source, {
    frameRate: fps,
    maximumPacketCount: frames.length,
  });
  await output.start();

  return { ctx, output, source };
};

// FFmpeg初期化
const initFFmpeg = async () => {
  const ffmpeg = await loadFFmpeg();
  // 一時ファイル削除
  for (const f of await ffmpeg.listDir("tmp")) {
    if (!f.isDir) await ffmpeg.deleteFile(`tmp/${f.name}`);
  }
};

// FFmpegでGIFエンコード
const encodeGif = async (fps: number, alphaThreshold: number) => {
  const ffmpeg = await loadFFmpeg();
  const outputGifFileName = "tmp/output.gif";
  await ffmpeg.exec([
    "-framerate",
    fps.toString(),
    "-i",
    "tmp/output_frame-%04d.png",
    "-filter_complex",
    `[0:v] split [a][b];[a] palettegen [p];[b][p] paletteuse=dither=sierra2_4a:alpha_threshold=${alphaThreshold}`,
    "-loop",
    "0",
    outputGifFileName,
  ]);

  const outputData = (await ffmpeg.readFile(
    outputGifFileName
  )) as Uint8Array<ArrayBuffer>;
  const blob = new Blob([outputData], { type: "image/gif" });
  const url = URL.createObjectURL(blob);

  // 一時ファイル削除
  for (const f of await ffmpeg.listDir("tmp")) {
    if (!f.isDir) await ffmpeg.deleteFile(`tmp/${f.name}`);
  }

  return { blob, url };
};

// GIF -> GIF / Video
export const processGif = async (
  file: File,
  options: ImgProcUserOptions,
  signal: AbortSignal,
  setProgress: (progress: { current: number; total: number } | null) => void
): Promise<BackgroundRemovalResult> => {
  const startTime = performance.now();

  const isGif = options.videoFormat === "gif";
  const isWebm = options.videoFormat === "webm";

  if (isGif) await initFFmpeg();

  const buffer = await file.arrayBuffer();
  const gifInfo = decode(buffer);
  const frames = await decodeFrames(buffer, { workerUrl });

  if (frames.length === 0) {
    throw new Error("No frames found in GIF");
  }

  // FPSを計算（GIFのdelayから）
  const avgDelay = frames.reduce((sum, f) => sum + f.delay, 0) / frames.length;
  const fps = Math.round(1000 / (avgDelay || 100)); // delayはミリ秒
  const frameDur = 1 / fps;

  const { ctx, output, source } = isWebm
    ? await initMediabunnyOutput(gifInfo.width, gifInfo.height, fps)
    : {};

  for (let i = 0; i < frames.length; i++) {
    signal.throwIfAborted();
    const frame = frames[i];
    const raw = new RawImage(frame.data, frame.width, frame.height, 4);
    const rgbaOut = await removeBackground(raw, options);

    if (isWebm) {
      // キャンバスに描画
      ctx?.clearRect(0, 0, frame.width, frame.height);
      ctx?.drawImage(rgbaOut.toCanvas(), 0, 0);

      // ビデオフレームとして追加
      const timestamp = i * frameDur;
      await source?.add(timestamp, frameDur);
    }

    setProgress({ current: i + 1, total: frames.length });
    await new Promise((resolve) =>
      requestAnimationFrame(() => resolve(undefined))
    );

    if (isGif) {
      const ffmpeg = await loadFFmpeg();
      const outputBlob = await rgbaOut.toBlob();
      const outputBuffer = await outputBlob.arrayBuffer();
      const frameNumber = i.toString().padStart(4, "0");
      const outputFrameFileName = `tmp/output_frame-${frameNumber}.png`;
      await ffmpeg.writeFile(outputFrameFileName, new Uint8Array(outputBuffer));
    }
  }

  setProgress(null);

  let blob, url;
  if (isGif) {
    // FFmpegでGIFエンコード
    ({ blob, url } = await encodeGif(fps, options.alphaStrength));
  }

  if (isWebm) {
    // 最終化
    await output?.finalize();
    const mime = await output?.getMimeType();
    blob = new Blob([output?.target.buffer!], { type: mime });
    url = URL.createObjectURL(blob);
  }

  return {
    blob: blob!,
    transparentDataUrl: url!,
    width: gifInfo.width,
    height: gifInfo.height,
    inferenceMs: Math.round(performance.now() - startTime),
    frameCount: frames.length,
    type: isGif ? "gif" : "video",
  };
};

// Video -> GIF / Video
export const processVideo = async (
  file: File,
  options: ImgProcUserOptions,
  signal: AbortSignal,
  setProgress: (progress: { current: number; total: number } | null) => void
): Promise<BackgroundRemovalResult> => {
  const startTime = performance.now();

  const isGif = options.videoFormat === "gif";
  const isWebm = options.videoFormat === "webm";

  if (isGif) await initFFmpeg();

  const input = new Input({
    source: new BlobSource(file),
    formats: ALL_FORMATS,
  });
  const videoTrack = await input.getPrimaryVideoTrack();
  if (!videoTrack) {
    input.dispose();
    throw new Error("No video track found");
  }
  const videoCanBeTransparent = videoTrack
    ? await videoTrack.canBeTransparent()
    : false;
  const sink = new CanvasSink(videoTrack, {
    poolSize: 3,
    fit: "contain",
    alpha: videoCanBeTransparent,
  });

  const stats = await videoTrack.computePacketStats();
  const fps = Math.round(stats.averagePacketRate || 30);
  const frameNum = stats.packetCount;
  const frameDur = 1 / fps;

  const { ctx, output, source } = isWebm
    ? await initMediabunnyOutput(
        videoTrack.displayWidth,
        videoTrack.displayHeight,
        fps
      )
    : {};

  let processedCount = 0;
  for await (const videoFrame of sink.canvases()) {
    signal.throwIfAborted();

    // 透明化
    const raw = RawImage.fromCanvas(videoFrame.canvas);
    const rgbaOut = await removeBackground(raw, options);

    if (isWebm) {
      // 描画
      ctx?.clearRect(0, 0, videoFrame.canvas.width, videoFrame.canvas.height);
      ctx?.drawImage(rgbaOut.toCanvas(), 0, 0);

      // キャンバスの現在の絵を 1 フレームとして追加
      await source?.add(videoFrame.timestamp, frameDur);
    }
    if (isGif) {
      const ffmpeg = await loadFFmpeg();
      const outputBlob = await rgbaOut.toBlob();
      const outputBuffer = await outputBlob.arrayBuffer();
      const frameNumber = processedCount.toString().padStart(4, "0");
      const outputFrameFileName = `tmp/output_frame-${frameNumber}.png`;
      await ffmpeg.writeFile(outputFrameFileName, new Uint8Array(outputBuffer));
    }
    processedCount++;
    setProgress({ current: processedCount, total: frameNum });
  }

  setProgress(null);

  let blob, url;
  if (isGif) {
    // FFmpegでGIFエンコード
    ({ blob, url } = await encodeGif(fps, options.alphaStrength));
  }

  if (isWebm) {
    // 最終化
    await output?.finalize();
    const mime = await output?.getMimeType();
    blob = new Blob([output?.target.buffer!], { type: mime });
    url = URL.createObjectURL(blob);
  }

  return {
    blob: blob!,
    transparentDataUrl: url!,
    width: videoTrack.displayWidth,
    height: videoTrack.displayHeight,
    inferenceMs: Math.round(performance.now() - startTime),
    frameCount: frameNum,
    type: isGif ? "gif" : "video",
  };
};
