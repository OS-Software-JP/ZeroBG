import type { GifEncoderOptions } from "./encoder";

export type GifWorkerPayload =
  | { type: "decode"; buffer: ArrayBuffer }
  | {
      type: "encoder-init";
      width: number;
      height: number;
      options: GifEncoderOptions;
    }
  | { type: "encoder-add-frame"; rgba: ArrayBuffer; delayMs: number }
  | { type: "encoder-finish" };

export type GifWorkerRequest = GifWorkerPayload & { id: number };

export type GifWorkerResponse =
  | { id: number; ok: true; value?: unknown }
  | { id: number; ok: false; error: string };
