import type { DecodedGif } from "./decoder";
import type { GifEncoderOptions } from "./encoder";
import type {
  GifWorkerPayload,
  GifWorkerRequest,
  GifWorkerResponse,
} from "./workerProtocol";

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
};

const createWorker = (): Worker =>
  new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

class GifWorkerRpc {
  private readonly worker = createWorker();
  private readonly pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private terminated = false;

  constructor() {
    this.worker.onmessage = (event: MessageEvent<GifWorkerResponse>) => {
      const response = event.data;
      const request = this.pending.get(response.id);
      if (!request) return;
      this.pending.delete(response.id);
      if (response.ok) request.resolve(response.value);
      else request.reject(new Error(response.error));
    };
    this.worker.onerror = (event) => {
      this.terminate(new Error(event.message || "GIF worker failed"));
    };
  }

  send<T>(payload: GifWorkerPayload, transfer: Transferable[] = []): Promise<T> {
    if (this.terminated) return Promise.reject(new Error("GIF worker stopped"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.worker.postMessage({ ...payload, id } as GifWorkerRequest, transfer);
    });
  }

  terminate(reason: unknown = new Error("GIF worker stopped")): void {
    if (this.terminated) return;
    this.terminated = true;
    this.worker.terminate();
    for (const request of this.pending.values()) request.reject(reason);
    this.pending.clear();
  }
}

const abortError = (): DOMException =>
  new DOMException("The operation was aborted", "AbortError");

export async function decodeGifAsync(
  buffer: ArrayBuffer,
  signal?: AbortSignal,
): Promise<DecodedGif> {
  signal?.throwIfAborted();
  const rpc = new GifWorkerRpc();
  const onAbort = () => rpc.terminate(abortError());
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    return await rpc.send<DecodedGif>({ type: "decode", buffer }, [buffer]);
  } finally {
    signal?.removeEventListener("abort", onAbort);
    rpc.terminate();
  }
}

export class GifEncoderWorker {
  private readonly rpc = new GifWorkerRpc();
  private readonly ready: Promise<void>;
  private finished = false;

  constructor(
    width: number,
    height: number,
    options: GifEncoderOptions = {},
  ) {
    this.ready = this.rpc.send<void>({
      type: "encoder-init",
      width,
      height,
      options,
    });
  }

  async addFrame(rgba: ArrayLike<number>, delayMs: number): Promise<void> {
    if (this.finished) throw new Error("Cannot add a frame to a finished GIF");
    await this.ready;
    const transferable = new Uint8ClampedArray(rgba.length);
    transferable.set(rgba);
    await this.rpc.send<void>(
      {
        type: "encoder-add-frame",
        rgba: transferable.buffer,
        delayMs,
      },
      [transferable.buffer],
    );
  }

  async finish(): Promise<Uint8Array<ArrayBuffer>> {
    if (this.finished) throw new Error("GIF encoder has already been finished");
    this.finished = true;
    try {
      await this.ready;
      return await this.rpc.send<Uint8Array<ArrayBuffer>>({
        type: "encoder-finish",
      });
    } finally {
      this.rpc.terminate();
    }
  }

  terminate(reason?: unknown): void {
    this.finished = true;
    this.rpc.terminate(reason);
  }
}
