import { describe, expect, test } from "bun:test";

import { ByteWriter } from "../src/lib/gif/binary";
import { decodeGif } from "../src/lib/gif/decoder";
import { GifEncoder } from "../src/lib/gif/encoder";
import { decodeGifLzw, encodeGifLzw } from "../src/lib/gif/lzw";

const bytesFromBase64 = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(value), (character) => character.charCodeAt(0));

type FixtureFrame = {
  indices: Uint8Array;
  left?: number;
  top?: number;
  width: number;
  height: number;
  delayCs?: number;
  disposal?: number;
  transparent?: boolean;
  interlaced?: boolean;
};

const createFixtureGif = (
  width: number,
  height: number,
  frames: FixtureFrame[],
): Uint8Array<ArrayBuffer> => {
  const writer = new ByteWriter();
  writer.writeAscii("GIF89a");
  writer.writeUint16(width);
  writer.writeUint16(height);
  writer.writeByte(0xf1); // Global 4-color table
  writer.writeByte(0); // Background index
  writer.writeByte(0);
  writer.writeBytes([
    0,
    0,
    0, // black / transparent
    255,
    0,
    0, // red
    0,
    255,
    0, // green
    0,
    0,
    255, // blue
  ]);

  for (const frame of frames) {
    writer.writeByte(0x21);
    writer.writeByte(0xf9);
    writer.writeByte(4);
    writer.writeByte(
      ((frame.disposal ?? 1) << 2) | (frame.transparent ? 1 : 0),
    );
    writer.writeUint16(frame.delayCs ?? 1);
    writer.writeByte(0);
    writer.writeByte(0);

    writer.writeByte(0x2c);
    writer.writeUint16(frame.left ?? 0);
    writer.writeUint16(frame.top ?? 0);
    writer.writeUint16(frame.width);
    writer.writeUint16(frame.height);
    writer.writeByte(frame.interlaced ? 0x40 : 0);
    writer.writeByte(2);
    writer.writeSubBlocks(encodeGifLzw(2, frame.indices));
  }

  writer.writeByte(0x3b);
  return writer.toUint8Array();
};

const pixelAt = (
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
): number[] => Array.from(data.slice((y * width + x) * 4, (y * width + x) * 4 + 4));

describe("GIF LZW", () => {
  test("round-trips across code-width and dictionary reset boundaries", () => {
    for (let minimumCodeSize = 2; minimumCodeSize <= 8; minimumCodeSize++) {
      const symbolCount = 1 << minimumCodeSize;
      for (const length of [1, 2, 7, 64, 1024, 20_000]) {
        const source = Uint8Array.from(
          { length },
          (_, index) => (index * 17 + (index >>> 3) * 11) % symbolCount,
        );
        const encoded = encodeGifLzw(minimumCodeSize, source);
        expect(decodeGifLzw(minimumCodeSize, encoded, length)).toEqual(source);
      }
    }
  });
});

describe("GIF decoder", () => {
  test("reads an independently generated transparent GIF", () => {
    const source = bytesFromBase64(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
    );
    const gif = decodeGif(source);
    expect([gif.width, gif.height, gif.frames.length]).toEqual([1, 1, 1]);
    expect(Array.from(gif.frames[0].data)).toEqual([0, 0, 0, 0]);
  });

  test("deinterlaces rows", () => {
    // Stream row order for a 4-row interlaced image is 0, 2, 1, 3.
    const source = createFixtureGif(2, 4, [
      {
        width: 2,
        height: 4,
        interlaced: true,
        indices: new Uint8Array([1, 1, 3, 3, 2, 2, 1, 1]),
      },
    ]);
    const frame = decodeGif(source).frames[0];
    expect(pixelAt(frame.data, 2, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixelAt(frame.data, 2, 0, 1)).toEqual([0, 255, 0, 255]);
    expect(pixelAt(frame.data, 2, 0, 2)).toEqual([0, 0, 255, 255]);
    expect(pixelAt(frame.data, 2, 0, 3)).toEqual([255, 0, 0, 255]);
  });

  test("applies restore-to-background and restore-to-previous disposal", () => {
    const source = createFixtureGif(3, 2, [
      {
        width: 3,
        height: 2,
        indices: new Uint8Array(6).fill(1),
        disposal: 1,
      },
      {
        left: 1,
        top: 0,
        width: 1,
        height: 1,
        indices: new Uint8Array([2]),
        disposal: 3,
      },
      {
        left: 0,
        top: 1,
        width: 1,
        height: 1,
        indices: new Uint8Array([3]),
        disposal: 2,
        transparent: true,
      },
      {
        left: 2,
        top: 1,
        width: 1,
        height: 1,
        indices: new Uint8Array([2]),
      },
    ]);
    const gif = decodeGif(source);

    expect(pixelAt(gif.frames[1].data, 3, 1, 0)).toEqual([0, 255, 0, 255]);
    expect(pixelAt(gif.frames[2].data, 3, 1, 0)).toEqual([255, 0, 0, 255]);
    expect(pixelAt(gif.frames[2].data, 3, 0, 1)).toEqual([0, 0, 255, 255]);
    expect(pixelAt(gif.frames[3].data, 3, 0, 1)).toEqual([0, 0, 0, 0]);
    expect(pixelAt(gif.frames[3].data, 3, 2, 1)).toEqual([0, 255, 0, 255]);
  });
});

describe("GIF encoder", () => {
  test("clears the previous position before drawing a moving transparent frame", () => {
    const width = 3;
    const first = new Uint8ClampedArray(width * 4);
    const second = new Uint8ClampedArray(width * 4);
    first.set([255, 0, 0, 255], 0);
    second.set([255, 0, 0, 255], 4);

    const encoder = new GifEncoder(width, 1, { dither: false });
    encoder.addFrame(first, 100);
    encoder.addFrame(second, 100);
    const encoded = encoder.finish();
    const gif = decodeGif(encoded);

    expect(pixelAt(gif.frames[0].data, width, 0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixelAt(gif.frames[1].data, width, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(pixelAt(gif.frames[1].data, width, 1, 0)).toEqual([255, 0, 0, 255]);

    const controlOffset = encoded.findIndex(
      (value, index) =>
        value === 0x21 && encoded[index + 1] === 0xf9 && encoded[index + 2] === 4,
    );
    expect(controlOffset).toBeGreaterThanOrEqual(0);
    expect((encoded[controlOffset + 3] >>> 2) & 0x07).toBe(2);
    expect(encoded[controlOffset + 6]).toBe(0);
  });

  test("preserves animation timing, looping, colors, and transparency", () => {
    const width = 8;
    const height = 8;
    const first = new Uint8ClampedArray(width * height * 4);
    const second = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 4;
        first.set(x < 4 ? [255, 0, 0, 255] : [0, 255, 0, 255], offset);
        second.set(y < 4 ? [0, 0, 255, 255] : [255, 255, 0, 255], offset);
        if (x === y) {
          first[offset + 3] = 0;
          second[offset + 3] = 0;
        }
      }
    }

    const encoder = new GifEncoder(width, height, {
      alphaThreshold: 127,
      dither: true,
      loopCount: 3,
    });
    encoder.addFrame(first, 80);
    encoder.addFrame(second, 120);
    const gif = decodeGif(encoder.finish());

    expect(gif.loopCount).toBe(3);
    expect(gif.frames.map((frame) => frame.delay)).toEqual([80, 120]);
    expect(pixelAt(gif.frames[0].data, width, 0, 0)[3]).toBe(0);
    expect(pixelAt(gif.frames[0].data, width, 1, 0)).toEqual([255, 0, 0, 255]);
    expect(pixelAt(gif.frames[0].data, width, 7, 0)).toEqual([0, 255, 0, 255]);
    expect(pixelAt(gif.frames[1].data, width, 0, 7)).toEqual([255, 255, 0, 255]);
  });
});
