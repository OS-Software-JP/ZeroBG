import type { WrappedCanvas } from "mediabunny";

export type SrcType = string | File | Blob;

export type SrcFormatHint = "gif" | "image" | "video" | "audio";

export type CanvasFrameSink = {
  canvases: (
    startTimestamp?: number
  ) => AsyncGenerator<WrappedCanvas, void, unknown>;
};
