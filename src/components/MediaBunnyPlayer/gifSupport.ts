import { decodeGifAsync, type DecodedGifFrame } from "@/lib/gif";
import type { CanvasFrameSink, SrcFormatHint, SrcType } from "./types";

const GIF_HEADER_LENGTH = 6;
const DEFAULT_GIF_DELAY_MS = 100;

const isGifBuffer = (buffer: ArrayBuffer): boolean => {
  if (buffer.byteLength < GIF_HEADER_LENGTH) {
    return false;
  }
  const header = new Uint8Array(buffer, 0, GIF_HEADER_LENGTH);
  return (
    header[0] === 0x47 &&
    header[1] === 0x49 &&
    header[2] === 0x46 &&
    header[3] === 0x38 &&
    (header[4] === 0x39 || header[4] === 0x37) &&
    header[5] === 0x61
  );
};

const normalizedGifUrl = (url: string): string => {
  const trimmed = url.trim();
  if (!trimmed) {
    return trimmed;
  }
  const hashIndex = trimmed.indexOf("#");
  const queryIndex = trimmed.indexOf("?");
  const cutIndex =
    hashIndex === -1
      ? queryIndex
      : queryIndex === -1
      ? hashIndex
      : Math.min(hashIndex, queryIndex);
  return cutIndex === -1 ? trimmed : trimmed.slice(0, cutIndex);
};

const shouldAttemptGifFetch = (url: string): boolean => {
  const normalized = normalizedGifUrl(url);
  if (!normalized) {
    return false;
  }
  return (
    /^data:image\/gif/i.test(normalized) ||
    normalized.startsWith("blob:") ||
    /\.gif$/i.test(normalized)
  );
};

const ensureDelayMs = (delay: number): number => {
  if (Number.isFinite(delay) && delay > 0) {
    return delay;
  }
  return DEFAULT_GIF_DELAY_MS;
};

const createCanvas = (width: number, height: number) => {
  if (typeof document !== "undefined" && "createElement" in document) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height);
  }
  throw new Error("Canvas is not supported in the current environment.");
};

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const get2dContext = (c: HTMLCanvasElement | OffscreenCanvas): Ctx2D => {
  const ctx = c.getContext("2d") as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | ImageBitmapRenderingContext
    | null;

  if (!ctx || !("putImageData" in ctx)) {
    throw new Error("Failed to acquire 2D context for GIF rendering.");
  }
  return ctx;
};

type TimedGifFrame = {
  frame: DecodedGifFrame;
  timestamp: number;
  duration: number;
};

const createGifTimeline = (
  decodedFrames: DecodedGifFrame[]
): { frames: TimedGifFrame[]; totalDuration: number } => {
  const frames: TimedGifFrame[] = [];
  let timestamp = 0;

  for (const frame of decodedFrames) {
    const duration = ensureDelayMs(frame.delay) / 1000;
    frames.push({
      frame,
      timestamp,
      duration,
    });
    timestamp += duration;
  }

  return { frames, totalDuration: timestamp };
};

export class GifCanvasSink implements CanvasFrameSink {
  private readonly frames: TimedGifFrame[];
  private canvasPool: Array<HTMLCanvasElement | OffscreenCanvas> | null = null;
  private contextPool: Ctx2D[] | null = null;

  constructor(frames: TimedGifFrame[]) {
    this.frames = frames;
  }

  private ensureFramePool(width: number, height: number) {
    if (!this.canvasPool || !this.contextPool) {
      this.canvasPool = [
        createCanvas(width, height),
        createCanvas(width, height),
      ];
      this.contextPool = this.canvasPool.map(get2dContext);
    }
    return { canvases: this.canvasPool, contexts: this.contextPool };
  }

  private async *iterateFrames(fromIndex: number) {
    const firstFrame = this.frames[fromIndex]?.frame;
    if (!firstFrame) return;

    // Keep only the displayed and prefetched frame canvases. Alternating
    // between two slots prevents prefetching from mutating the displayed
    // frame while avoiding a canvas allocation for every GIF frame or loop.
    const { canvases, contexts } = this.ensureFramePool(
      firstFrame.width,
      firstFrame.height
    );

    for (let i = fromIndex; i < this.frames.length; i++) {
      const { frame, timestamp, duration } = this.frames[i];
      const slot = (i - fromIndex) % canvases.length;
      const canvas = canvases[slot];
      const ctx = contexts[slot];
      if (canvas.width !== frame.width) canvas.width = frame.width;
      if (canvas.height !== frame.height) canvas.height = frame.height;

      const imageData = new ImageData(
        frame.data as Uint8ClampedArray<ArrayBuffer>,
        frame.width,
        frame.height
      );
      ctx.putImageData(imageData, 0, 0);

      yield {
        canvas,
        timestamp,
        duration,
      };
    }
  }

  canvases(startTimestamp = 0) {
    const { frames } = this;
    if (frames.length === 0) {
      return (async function* emptyGenerator() {})();
    }

    let startIndex = frames.findIndex(
      (frame) => frame.timestamp + frame.duration > startTimestamp
    );
    if (startIndex < 0) {
      startIndex = frames.length;
    }
    return this.iterateFrames(Math.max(0, startIndex));
  }
}

export type GifPlaybackContext = {
  sink: CanvasFrameSink;
  width: number;
  height: number;
  totalDuration: number;
};

export const createGifPlaybackContext = async (
  buffer: ArrayBuffer
): Promise<GifPlaybackContext> => {
  const gif = await decodeGifAsync(buffer);
  const decodedFrames = gif.frames;

  if (!decodedFrames.length) {
    throw new Error("No frames found in GIF source.");
  }

  const { frames, totalDuration } = createGifTimeline(decodedFrames);

  return {
    sink: new GifCanvasSink(frames),
    width: gif.width,
    height: gif.height,
    totalDuration,
  };
};

export const maybeLoadGifBuffer = async (
  resource: SrcType,
  formatHint?: SrcFormatHint
): Promise<ArrayBuffer | null> => {
  if (formatHint && formatHint !== "gif") {
    return null;
  }

  if (typeof Blob !== "undefined" && resource instanceof Blob) {
    const type = resource.type?.toLowerCase() ?? "";
    const looksLikeGif =
      type === "image/gif" ||
      (typeof File !== "undefined" &&
        resource instanceof File &&
        /\.gif$/i.test(resource.name));

    if (looksLikeGif) {
      const buffer = await resource.arrayBuffer();
      return isGifBuffer(buffer) ? buffer : null;
    }

    const headerBuffer = await resource
      .slice(0, GIF_HEADER_LENGTH)
      .arrayBuffer();
    if (isGifBuffer(headerBuffer)) {
      return resource.arrayBuffer();
    }
    return null;
  }

  if (typeof resource === "string" && shouldAttemptGifFetch(resource)) {
    const response = await fetch(resource);
    if (!response.ok) {
      throw new Error(
        `Failed to fetch GIF resource (status ${response.status}).`
      );
    }
    const buffer = await response.arrayBuffer();
    return isGifBuffer(buffer) ? buffer : null;
  }

  return null;
};
