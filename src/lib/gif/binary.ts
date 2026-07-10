export class ByteReader {
  private readonly bytes: Uint8Array;
  private offset = 0;

  constructor(buffer: ArrayBuffer | Uint8Array) {
    this.bytes =
      buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  readByte(): number {
    if (this.offset >= this.bytes.length) {
      throw new Error("Unexpected end of GIF data");
    }
    return this.bytes[this.offset++];
  }

  readUint16(): number {
    const low = this.readByte();
    return low | (this.readByte() << 8);
  }

  readBytes(length: number): Uint8Array {
    if (length < 0 || this.offset + length > this.bytes.length) {
      throw new Error("Unexpected end of GIF data");
    }
    const result = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return result;
  }

  readSubBlocks(): Uint8Array {
    const chunks: Uint8Array[] = [];
    let totalLength = 0;

    while (true) {
      const length = this.readByte();
      if (length === 0) break;
      const chunk = this.readBytes(length);
      chunks.push(chunk);
      totalLength += chunk.length;
    }

    const result = new Uint8Array(totalLength);
    let offset = 0;
    for (const chunk of chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }
}

export class ByteWriter {
  private bytes: Uint8Array;
  private offset = 0;

  constructor(initialCapacity = 1024) {
    this.bytes = new Uint8Array(Math.max(16, initialCapacity));
  }

  private ensureCapacity(additionalLength: number): void {
    const requiredLength = this.offset + additionalLength;
    if (requiredLength <= this.bytes.length) return;

    let capacity = this.bytes.length;
    while (capacity < requiredLength) capacity *= 2;
    const next = new Uint8Array(capacity);
    next.set(this.bytes);
    this.bytes = next;
  }

  writeByte(value: number): void {
    this.ensureCapacity(1);
    this.bytes[this.offset++] = value;
  }

  writeUint16(value: number): void {
    this.writeByte(value & 0xff);
    this.writeByte((value >>> 8) & 0xff);
  }

  writeBytes(values: ArrayLike<number>): void {
    this.ensureCapacity(values.length);
    this.bytes.set(values, this.offset);
    this.offset += values.length;
  }

  writeAscii(value: string): void {
    this.ensureCapacity(value.length);
    for (let i = 0; i < value.length; i++) {
      this.bytes[this.offset++] = value.charCodeAt(i) & 0xff;
    }
  }

  writeSubBlocks(values: Uint8Array): void {
    for (let offset = 0; offset < values.length; offset += 255) {
      const length = Math.min(255, values.length - offset);
      this.writeByte(length);
      this.writeBytes(values.subarray(offset, offset + length));
    }
    this.writeByte(0);
  }

  toUint8Array(): Uint8Array<ArrayBuffer> {
    return this.bytes.slice(0, this.offset);
  }
}
