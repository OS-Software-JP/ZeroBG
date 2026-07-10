import { ByteWriter } from "./binary";
import { encodeGifLzw } from "./lzw";

type HistogramColor = {
  key: number;
  count: number;
  sumR: number;
  sumG: number;
  sumB: number;
  r: number;
  g: number;
  b: number;
};

type ColorBox = {
  colors: HistogramColor[];
  count: number;
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
};

type QuantizedFrame = {
  indices: Uint8Array<ArrayBuffer>;
  palette: Uint8Array<ArrayBuffer>;
  tableSize: number;
  minimumCodeSize: number;
  transparentIndex: number | null;
};

export type GifEncoderOptions = {
  alphaThreshold?: number;
  dither?: boolean;
  loopCount?: number;
};

const HISTOGRAM_SIZE = 1 << 15;

const histogramKey = (r: number, g: number, b: number): number =>
  ((r >>> 3) << 10) | ((g >>> 3) << 5) | (b >>> 3);

const createColorBox = (colors: HistogramColor[]): ColorBox => {
  let count = 0;
  let rMin = 255;
  let rMax = 0;
  let gMin = 255;
  let gMax = 0;
  let bMin = 255;
  let bMax = 0;

  for (const color of colors) {
    count += color.count;
    rMin = Math.min(rMin, color.r);
    rMax = Math.max(rMax, color.r);
    gMin = Math.min(gMin, color.g);
    gMax = Math.max(gMax, color.g);
    bMin = Math.min(bMin, color.b);
    bMax = Math.max(bMax, color.b);
  }

  return { colors, count, rMin, rMax, gMin, gMax, bMin, bMax };
};

const splitColorBox = (box: ColorBox): [ColorBox, ColorBox] => {
  const rRange = box.rMax - box.rMin;
  const gRange = box.gMax - box.gMin;
  const bRange = box.bMax - box.bMin;
  const channel = rRange >= gRange && rRange >= bRange ? "r" : gRange >= bRange ? "g" : "b";

  box.colors.sort((a, b) => a[channel] - b[channel]);
  const midpoint = box.count / 2;
  let cumulative = 0;
  let splitIndex = 1;
  for (let i = 0; i < box.colors.length - 1; i++) {
    cumulative += box.colors[i].count;
    if (cumulative >= midpoint) {
      splitIndex = i + 1;
      break;
    }
  }

  return [
    createColorBox(box.colors.slice(0, splitIndex)),
    createColorBox(box.colors.slice(splitIndex)),
  ];
};

const buildPalette = (
  colors: HistogramColor[],
  maximumColors: number,
): { palette: Uint8Array<ArrayBuffer>; lookup: Int16Array<ArrayBuffer> } => {
  const lookup = new Int16Array(HISTOGRAM_SIZE);
  lookup.fill(-1);
  if (colors.length === 0) {
    return { palette: new Uint8Array([0, 0, 0]), lookup };
  }

  const boxes = [createColorBox(colors)];
  while (boxes.length < maximumColors) {
    let candidateIndex = -1;
    let candidateScore = -1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.colors.length < 2) continue;
      const range = Math.max(
        box.rMax - box.rMin,
        box.gMax - box.gMin,
        box.bMax - box.bMin,
      );
      const score = range * box.count;
      if (score > candidateScore) {
        candidateIndex = i;
        candidateScore = score;
      }
    }
    if (candidateIndex < 0) break;

    const [first, second] = splitColorBox(boxes[candidateIndex]);
    boxes.splice(candidateIndex, 1, first, second);
  }

  const palette = new Uint8Array(boxes.length * 3);
  for (let paletteIndex = 0; paletteIndex < boxes.length; paletteIndex++) {
    const box = boxes[paletteIndex];
    let count = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (const color of box.colors) {
      count += color.count;
      sumR += color.sumR;
      sumG += color.sumG;
      sumB += color.sumB;
      lookup[color.key] = paletteIndex;
    }
    palette[paletteIndex * 3] = Math.round(sumR / count);
    palette[paletteIndex * 3 + 1] = Math.round(sumG / count);
    palette[paletteIndex * 3 + 2] = Math.round(sumB / count);
  }
  return { palette, lookup };
};

const clampByte = (value: number): number =>
  Math.max(0, Math.min(255, Math.round(value)));

const quantizeFrame = (
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  alphaThreshold: number,
  dither: boolean,
): QuantizedFrame => {
  const pixelCount = width * height;
  if (rgba.length !== pixelCount * 4) {
    throw new Error("GIF frame does not match the encoder dimensions");
  }

  const counts = new Uint32Array(HISTOGRAM_SIZE);
  const sumR = new Float64Array(HISTOGRAM_SIZE);
  const sumG = new Float64Array(HISTOGRAM_SIZE);
  const sumB = new Float64Array(HISTOGRAM_SIZE);
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const offset = pixel * 4;
    if (rgba[offset + 3] <= alphaThreshold) {
      continue;
    }
    const key = histogramKey(rgba[offset], rgba[offset + 1], rgba[offset + 2]);
    counts[key]++;
    sumR[key] += rgba[offset];
    sumG[key] += rgba[offset + 1];
    sumB[key] += rgba[offset + 2];
  }

  const colors: HistogramColor[] = [];
  for (let key = 0; key < HISTOGRAM_SIZE; key++) {
    const count = counts[key];
    if (count === 0) continue;
    colors.push({
      key,
      count,
      sumR: sumR[key],
      sumG: sumG[key],
      sumB: sumB[key],
      r: sumR[key] / count,
      g: sumG[key] / count,
      b: sumB[key] / count,
    });
  }

  // Index 0 is always reserved for transparency. Keeping it aligned with the
  // logical-screen background index makes disposal-to-background reliably
  // clear old frames across browser GIF implementations.
  const maximumOpaqueColors = 255;
  const { palette, lookup } = buildPalette(colors, maximumOpaqueColors);
  const paletteColorCount = palette.length / 3;
  const transparentIndex = 0;
  const totalColorCount = paletteColorCount + 1;
  let tableSize = 2;
  while (tableSize < totalColorCount) tableSize *= 2;
  const minimumCodeSize = Math.max(2, Math.log2(tableSize));
  const indices = new Uint8Array(pixelCount);

  const nearestCache = new Int16Array(HISTOGRAM_SIZE);
  nearestCache.fill(-1);
  for (let key = 0; key < lookup.length; key++) {
    if (lookup[key] >= 0) nearestCache[key] = lookup[key];
  }

  const nearestColor = (r: number, g: number, b: number): number => {
    const key = histogramKey(r, g, b);
    const cached = nearestCache[key];
    if (cached >= 0) return cached;

    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < paletteColorCount; index++) {
      const paletteOffset = index * 3;
      const dr = r - palette[paletteOffset];
      const dg = g - palette[paletteOffset + 1];
      const db = b - palette[paletteOffset + 2];
      const distance = dr * dr + dg * dg + db * db;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    nearestCache[key] = bestIndex;
    return bestIndex;
  };

  if (!dither) {
    for (let pixel = 0; pixel < pixelCount; pixel++) {
      const offset = pixel * 4;
      if (rgba[offset + 3] <= alphaThreshold) {
        indices[pixel] = transparentIndex;
      } else {
        indices[pixel] =
          nearestColor(rgba[offset], rgba[offset + 1], rgba[offset + 2]) + 1;
      }
    }
  } else {
    let currentR = new Float32Array(width + 2);
    let currentG = new Float32Array(width + 2);
    let currentB = new Float32Array(width + 2);
    let nextR = new Float32Array(width + 2);
    let nextG = new Float32Array(width + 2);
    let nextB = new Float32Array(width + 2);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x;
        const offset = pixel * 4;
        if (rgba[offset + 3] <= alphaThreshold) {
          indices[pixel] = transparentIndex;
          continue;
        }

        const errorIndex = x + 1;
        const r = clampByte(rgba[offset] + currentR[errorIndex]);
        const g = clampByte(rgba[offset + 1] + currentG[errorIndex]);
        const b = clampByte(rgba[offset + 2] + currentB[errorIndex]);
        const paletteIndex = nearestColor(r, g, b);
        indices[pixel] = paletteIndex + 1;
        const paletteOffset = paletteIndex * 3;
        const errorR = r - palette[paletteOffset];
        const errorG = g - palette[paletteOffset + 1];
        const errorB = b - palette[paletteOffset + 2];

        currentR[errorIndex + 1] += (errorR * 7) / 16;
        currentG[errorIndex + 1] += (errorG * 7) / 16;
        currentB[errorIndex + 1] += (errorB * 7) / 16;
        nextR[errorIndex - 1] += (errorR * 3) / 16;
        nextG[errorIndex - 1] += (errorG * 3) / 16;
        nextB[errorIndex - 1] += (errorB * 3) / 16;
        nextR[errorIndex] += (errorR * 5) / 16;
        nextG[errorIndex] += (errorG * 5) / 16;
        nextB[errorIndex] += (errorB * 5) / 16;
        nextR[errorIndex + 1] += errorR / 16;
        nextG[errorIndex + 1] += errorG / 16;
        nextB[errorIndex + 1] += errorB / 16;
      }

      [currentR, nextR] = [nextR, currentR];
      [currentG, nextG] = [nextG, currentG];
      [currentB, nextB] = [nextB, currentB];
      nextR.fill(0);
      nextG.fill(0);
      nextB.fill(0);
    }
  }

  return {
    indices,
    palette,
    tableSize,
    minimumCodeSize,
    transparentIndex,
  };
};

const createHeader = (
  width: number,
  height: number,
  loopCount: number,
): Uint8Array<ArrayBuffer> => {
  const writer = new ByteWriter(64);
  writer.writeAscii("GIF89a");
  writer.writeUint16(width);
  writer.writeUint16(height);
  writer.writeByte(0xf0); // 8-bit color resolution, 2-color global table
  writer.writeByte(0);
  writer.writeByte(0);
  // The global background index and every frame's transparent index are both
  // zero. The second entry only completes the minimum-size GIF color table.
  writer.writeBytes([0, 0, 0, 0, 0, 0]);

  writer.writeByte(0x21);
  writer.writeByte(0xff);
  writer.writeByte(11);
  writer.writeAscii("NETSCAPE2.0");
  writer.writeByte(3);
  writer.writeByte(1);
  writer.writeUint16(loopCount);
  writer.writeByte(0);
  return writer.toUint8Array();
};

export class GifEncoder {
  readonly width: number;
  readonly height: number;
  private readonly chunks: Uint8Array<ArrayBuffer>[];
  private readonly alphaThreshold: number;
  private readonly dither: boolean;
  private totalLength: number;
  private frameCount = 0;
  private finished = false;

  constructor(
    width: number,
    height: number,
    options: GifEncoderOptions = {},
  ) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 0xffff ||
      height > 0xffff
    ) {
      throw new Error(`Unsupported GIF dimensions: ${width}x${height}`);
    }

    this.alphaThreshold = Math.max(
      0,
      Math.min(255, Math.round(options.alphaThreshold ?? 127)),
    );
    this.width = width;
    this.height = height;
    this.dither = options.dither ?? true;
    const loopCount = Math.max(
      0,
      Math.min(0xffff, Math.round(options.loopCount ?? 0)),
    );
    const header = createHeader(width, height, loopCount);
    this.chunks = [header];
    this.totalLength = header.length;
  }

  addFrame(rgba: ArrayLike<number>, delayMs: number): void {
    if (this.finished) throw new Error("Cannot add a frame to a finished GIF");
    const frame = quantizeFrame(
      rgba,
      this.width,
      this.height,
      this.alphaThreshold,
      this.dither,
    );
    const compressed = encodeGifLzw(frame.minimumCodeSize, frame.indices);
    const writer = new ByteWriter(compressed.length + frame.tableSize * 3 + 64);

    writer.writeByte(0x21);
    writer.writeByte(0xf9);
    writer.writeByte(4);
    writer.writeByte((2 << 2) | 1);
    writer.writeUint16(
      Math.max(1, Math.min(0xffff, Math.round(delayMs / 10) || 1)),
    );
    writer.writeByte(frame.transparentIndex ?? 0);
    writer.writeByte(0);

    writer.writeByte(0x2c);
    writer.writeUint16(0);
    writer.writeUint16(0);
    writer.writeUint16(this.width);
    writer.writeUint16(this.height);
    writer.writeByte(0x80 | (Math.log2(frame.tableSize) - 1));
    writer.writeBytes([0, 0, 0]);
    writer.writeBytes(frame.palette);
    for (
      let color = frame.palette.length / 3 +
        (frame.transparentIndex === null ? 0 : 1);
      color < frame.tableSize;
      color++
    ) {
      writer.writeBytes([0, 0, 0]);
    }
    writer.writeByte(frame.minimumCodeSize);
    writer.writeSubBlocks(compressed);

    const chunk = writer.toUint8Array();
    this.chunks.push(chunk);
    this.totalLength += chunk.length;
    this.frameCount++;
  }

  finish(): Uint8Array<ArrayBuffer> {
    if (this.finished) throw new Error("GIF encoder has already been finished");
    if (this.frameCount === 0) throw new Error("Cannot encode a GIF without frames");
    this.finished = true;

    const result = new Uint8Array(this.totalLength + 1);
    let offset = 0;
    for (const chunk of this.chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    result[offset] = 0x3b;
    return result;
  }
}
