import { decodeGif } from "./decoder";
import { GifEncoder } from "./encoder";
import type { GifWorkerRequest, GifWorkerResponse } from "./workerProtocol";

type WorkerScope = {
  onmessage: ((event: MessageEvent<GifWorkerRequest>) => void) | null;
  postMessage(message: GifWorkerResponse, transfer?: Transferable[]): void;
};

const scope = self as unknown as WorkerScope;
let encoder: GifEncoder | null = null;

scope.onmessage = (event) => {
  const request = event.data;
  try {
    if (request.type === "decode") {
      const gif = decodeGif(request.buffer);
      const transfers = gif.frames.map((frame) => frame.data.buffer);
      scope.postMessage({ id: request.id, ok: true, value: gif }, transfers);
      return;
    }

    if (request.type === "encoder-init") {
      encoder = new GifEncoder(
        request.width,
        request.height,
        request.options,
      );
      scope.postMessage({ id: request.id, ok: true });
      return;
    }

    if (!encoder) throw new Error("GIF encoder worker is not initialized");
    if (request.type === "encoder-add-frame") {
      encoder.addFrame(new Uint8ClampedArray(request.rgba), request.delayMs);
      scope.postMessage({ id: request.id, ok: true });
      return;
    }

    const data = encoder.finish();
    encoder = null;
    scope.postMessage({ id: request.id, ok: true, value: data }, [data.buffer]);
  } catch (error) {
    scope.postMessage({
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
