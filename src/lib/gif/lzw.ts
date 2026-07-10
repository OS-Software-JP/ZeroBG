import { ByteWriter } from "./binary";

const MAX_DICTIONARY_SIZE = 4096;

class LsbBitReader {
  private readonly bytes: Uint8Array;
  private offset = 0;
  private bits = 0;
  private buffer = 0;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  read(bitCount: number): number | null {
    while (this.bits < bitCount) {
      if (this.offset >= this.bytes.length) return null;
      this.buffer |= this.bytes[this.offset++] << this.bits;
      this.bits += 8;
    }

    const value = this.buffer & ((1 << bitCount) - 1);
    this.buffer >>>= bitCount;
    this.bits -= bitCount;
    return value;
  }
}

class LsbBitWriter {
  private readonly writer = new ByteWriter();
  private bits = 0;
  private buffer = 0;

  write(value: number, bitCount: number): void {
    this.buffer |= value << this.bits;
    this.bits += bitCount;

    while (this.bits >= 8) {
      this.writer.writeByte(this.buffer & 0xff);
      this.buffer >>>= 8;
      this.bits -= 8;
    }
  }

  finish(): Uint8Array<ArrayBuffer> {
    if (this.bits > 0) this.writer.writeByte(this.buffer & 0xff);
    return this.writer.toUint8Array();
  }
}

export function decodeGifLzw(
  minimumCodeSize: number,
  compressed: Uint8Array,
  expectedLength: number,
): Uint8Array<ArrayBuffer> {
  if (minimumCodeSize < 2 || minimumCodeSize > 8) {
    throw new Error(`Unsupported GIF LZW code size: ${minimumCodeSize}`);
  }

  const clearCode = 1 << minimumCodeSize;
  const endCode = clearCode + 1;
  const prefix = new Uint16Array(MAX_DICTIONARY_SIZE);
  const suffix = new Uint8Array(MAX_DICTIONARY_SIZE);
  const stack = new Uint8Array(MAX_DICTIONARY_SIZE + 1);
  const output = new Uint8Array(expectedLength);
  const reader = new LsbBitReader(compressed);

  for (let i = 0; i < clearCode; i++) suffix[i] = i;

  let codeSize = minimumCodeSize + 1;
  let available = clearCode + 2;
  let previousCode = -1;
  let firstByte = 0;
  let outputOffset = 0;

  while (outputOffset < expectedLength) {
    const nextCode = reader.read(codeSize);
    if (nextCode === null) break;

    if (nextCode === clearCode) {
      codeSize = minimumCodeSize + 1;
      available = clearCode + 2;
      previousCode = -1;
      continue;
    }
    if (nextCode === endCode) break;
    if (nextCode >= MAX_DICTIONARY_SIZE) {
      throw new Error("Invalid GIF LZW dictionary reference");
    }

    if (previousCode < 0) {
      if (nextCode >= clearCode) {
        throw new Error("Invalid first GIF LZW code");
      }
      firstByte = suffix[nextCode];
      output[outputOffset++] = firstByte;
      previousCode = nextCode;
      continue;
    }

    const inputCode = nextCode;
    let code = nextCode;
    let stackLength = 0;

    if (code === available) {
      stack[stackLength++] = firstByte;
      code = previousCode;
    } else if (code > available) {
      throw new Error("Invalid GIF LZW code sequence");
    }

    let guard = 0;
    while (code >= clearCode) {
      if (code >= available || guard++ >= MAX_DICTIONARY_SIZE) {
        throw new Error("Invalid GIF LZW prefix chain");
      }
      stack[stackLength++] = suffix[code];
      code = prefix[code];
    }

    firstByte = suffix[code];
    stack[stackLength++] = firstByte;

    while (stackLength > 0 && outputOffset < expectedLength) {
      output[outputOffset++] = stack[--stackLength];
    }

    if (available < MAX_DICTIONARY_SIZE) {
      prefix[available] = previousCode;
      suffix[available] = firstByte;
      available++;
      if (available === 1 << codeSize && codeSize < 12) codeSize++;
    }

    previousCode = inputCode;
  }

  if (outputOffset !== expectedLength) {
    throw new Error(
      `GIF LZW stream ended early (${outputOffset}/${expectedLength} pixels)`,
    );
  }

  return output;
}

export function encodeGifLzw(
  minimumCodeSize: number,
  indices: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (minimumCodeSize < 2 || minimumCodeSize > 8) {
    throw new Error(`Unsupported GIF LZW code size: ${minimumCodeSize}`);
  }

  const clearCode = 1 << minimumCodeSize;
  const endCode = clearCode + 1;
  const writer = new LsbBitWriter();
  const dictionary = new Map<number, number>();

  let codeSize = minimumCodeSize + 1;
  let nextCode = clearCode + 2;

  const resetDictionary = () => {
    dictionary.clear();
    codeSize = minimumCodeSize + 1;
    nextCode = clearCode + 2;
  };

  writer.write(clearCode, codeSize);
  if (indices.length === 0) {
    writer.write(endCode, codeSize);
    return writer.finish();
  }

  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const value = indices[i];
    const key = (prefix << 8) | value;
    const existingCode = dictionary.get(key);

    if (existingCode !== undefined) {
      prefix = existingCode;
      continue;
    }

    writer.write(prefix, codeSize);

    if (nextCode < MAX_DICTIONARY_SIZE) {
      dictionary.set(key, nextCode++);
      // The decoder adds entries one emitted code later, so the encoder changes
      // width only after crossing (rather than reaching) the current boundary.
      if (nextCode > 1 << codeSize && codeSize < 12) codeSize++;
    } else {
      writer.write(clearCode, codeSize);
      resetDictionary();
    }

    prefix = value;
  }

  writer.write(prefix, codeSize);
  // Reading the final prefix lets the decoder catch up by one dictionary entry.
  if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
  writer.write(endCode, codeSize);
  return writer.finish();
}
