// src/lib/fileHandlers.ts

import { RawImage } from "@huggingface/transformers";
import type { BackgroundRemovalResult, ImgProcUserOptions } from "../types";
import { removeBackground } from "./coreProcessor";
import { decodeGifAsync, GifEncoderWorker } from "./gif";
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
  fps: number,
  maximumPacketCount: number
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
    maximumPacketCount,
  });
  await output.start();

  return { ctx, output, source };
};

const drawRawImage = (
  ctx: CanvasRenderingContext2D,
  image: RawImage
) => {
  const pixels =
    image.data.buffer instanceof ArrayBuffer
      ? new Uint8ClampedArray(
          image.data.buffer,
          image.data.byteOffset,
          image.data.byteLength
        )
      : new Uint8ClampedArray(image.data);
  ctx.putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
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

  const buffer = await file.arrayBuffer();
  const gifInfo = await decodeGifAsync(buffer, signal);
  const frames = gifInfo.frames;

  if (frames.length === 0) {
    throw new Error("No frames found in GIF");
  }

  const frameDelays = frames.map((frame) =>
    frame.delay > 0 ? frame.delay : 100
  );
  const durationSeconds =
    frameDelays.reduce((sum, delay) => sum + delay, 0) / 1000;
  const fps = Math.max(1, Math.round(frames.length / durationSeconds));
  const gifEncoder = isGif
    ? new GifEncoderWorker(gifInfo.width, gifInfo.height, {
        alphaThreshold: options.alphaThreshold,
        loopCount: gifInfo.loopCount ?? 0,
      })
    : null;

  const { ctx, output, source } = isWebm
    ? await initMediabunnyOutput(
        gifInfo.width,
        gifInfo.height,
        fps,
        frames.length
      )
    : {};

  let encodedGif: Uint8Array<ArrayBuffer> | undefined;
  const onAbort = () => gifEncoder?.terminate(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    let timestamp = 0;
    for (let i = 0; i < frames.length; i++) {
      signal.throwIfAborted();
      const frame = frames[i];
      const frameDuration = frameDelays[i] / 1000;
      const raw = new RawImage(frame.data, frame.width, frame.height, 4);
      const rgbaOut = await removeBackground(raw, options);

      if (isWebm) {
        // キャンバスに描画
        ctx?.clearRect(0, 0, frame.width, frame.height);
        if (ctx) drawRawImage(ctx, rgbaOut);

        // ビデオフレームとして追加
        await source?.add(timestamp, frameDuration);
      }
      if (gifEncoder) await gifEncoder.addFrame(rgbaOut.data, frameDelays[i]);
      timestamp += frameDuration;

      setProgress({ current: i + 1, total: frames.length });
      await new Promise((resolve) =>
        requestAnimationFrame(() => resolve(undefined))
      );
    }
    if (gifEncoder) encodedGif = await gifEncoder.finish();
  } finally {
    signal.removeEventListener("abort", onAbort);
    gifEncoder?.terminate();
    setProgress(null);
  }

  let blob: Blob | undefined;
  let url: string | undefined;
  if (encodedGif) {
    blob = new Blob([encodedGif], { type: "image/gif" });
    url = URL.createObjectURL(blob);
  }

  if (isWebm && output) {
    // 最終化
    await output.finalize();
    const mime = await output.getMimeType();
    const buffer = output.target.buffer;
    if (!buffer) throw new Error("Failed to encode WebM output");
    blob = new Blob([buffer], { type: mime });
    url = URL.createObjectURL(blob);
  }

  if (!blob || !url) throw new Error("Failed to encode GIF/video output");

  return {
    blob,
    transparentDataUrl: url,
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
  const fps = Math.max(1, Math.round(stats.averagePacketRate || 30));
  const frameNum = stats.packetCount;
  const frameDur = 1 / fps;
  const gifEncoder = isGif
    ? new GifEncoderWorker(videoTrack.displayWidth, videoTrack.displayHeight, {
        alphaThreshold: options.alphaThreshold,
      })
    : null;

  const { ctx, output, source } = isWebm
    ? await initMediabunnyOutput(
        videoTrack.displayWidth,
        videoTrack.displayHeight,
        fps,
        frameNum
      )
    : {};

  let processedCount = 0;
  let encodedGif: Uint8Array<ArrayBuffer> | undefined;
  const onAbort = () => gifEncoder?.terminate(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    for await (const videoFrame of sink.canvases()) {
      signal.throwIfAborted();

      // 透明化
      const raw = RawImage.fromCanvas(videoFrame.canvas);
      const rgbaOut = await removeBackground(raw, options);

      if (isWebm) {
        // 描画
        ctx?.clearRect(0, 0, videoFrame.canvas.width, videoFrame.canvas.height);
        if (ctx) drawRawImage(ctx, rgbaOut);

        // キャンバスの現在の絵を 1 フレームとして追加
        await source?.add(videoFrame.timestamp, frameDur);
      }
      if (gifEncoder) await gifEncoder.addFrame(rgbaOut.data, frameDur * 1000);
      processedCount++;
      setProgress({ current: processedCount, total: frameNum });
    }
    if (gifEncoder) encodedGif = await gifEncoder.finish();
  } finally {
    signal.removeEventListener("abort", onAbort);
    gifEncoder?.terminate();
    input.dispose();
    setProgress(null);
  }

  let blob: Blob | undefined;
  let url: string | undefined;
  if (encodedGif) {
    blob = new Blob([encodedGif], { type: "image/gif" });
    url = URL.createObjectURL(blob);
  }

  if (isWebm && output) {
    // 最終化
    await output.finalize();
    const mime = await output.getMimeType();
    const buffer = output.target.buffer;
    if (!buffer) throw new Error("Failed to encode WebM output");
    blob = new Blob([buffer], { type: mime });
    url = URL.createObjectURL(blob);
  }

  if (!blob || !url) throw new Error("Failed to encode GIF/video output");

  return {
    blob,
    transparentDataUrl: url,
    width: videoTrack.displayWidth,
    height: videoTrack.displayHeight,
    inferenceMs: Math.round(performance.now() - startTime),
    frameCount: processedCount,
    type: isGif ? "gif" : "video",
  };
};
