import { ByteReader } from "./binary";
import { decodeGifLzw } from "./lzw";

const GIF_TRAILER = 0x3b;
const EXTENSION_INTRODUCER = 0x21;
const IMAGE_SEPARATOR = 0x2c;
const MAX_LOGICAL_PIXELS = 40_000_000;
const MAX_DECODED_FRAME_BYTES = 512 * 1024 * 1024;

type GraphicControl = {
  delayMs: number;
  disposalMethod: number;
  transparentIndex: number | null;
};

type FrameRect = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type DecodedGifFrame = {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
  delay: number;
  disposalMethod: number;
};

export type DecodedGif = {
  width: number;
  height: number;
  loopCount: number | null;
  frames: DecodedGifFrame[];
};

const defaultGraphicControl = (): GraphicControl => ({
  delayMs: 0,
  disposalMethod: 0,
  transparentIndex: null,
});

const readColorTable = (
  reader: ByteReader,
  colorCount: number,
): Uint8Array => reader.readBytes(colorCount * 3);

const getColor = (
  colorTable: Uint8Array | null,
  index: number,
): [number, number, number] | null => {
  const offset = index * 3;
  if (!colorTable || offset + 2 >= colorTable.length) return null;
  return [colorTable[offset], colorTable[offset + 1], colorTable[offset + 2]];
};

const fillRect = (
  canvas: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  rect: FrameRect,
  color: [number, number, number, number],
): void => {
  const xStart = Math.max(0, rect.left);
  const yStart = Math.max(0, rect.top);
  const xEnd = Math.min(canvasWidth, rect.left + rect.width);
  const yEnd = Math.min(canvasHeight, rect.top + rect.height);

  for (let y = yStart; y < yEnd; y++) {
    let offset = (y * canvasWidth + xStart) * 4;
    for (let x = xStart; x < xEnd; x++) {
      canvas[offset++] = color[0];
      canvas[offset++] = color[1];
      canvas[offset++] = color[2];
      canvas[offset++] = color[3];
    }
  }
};

const deinterlace = (
  indices: Uint8Array,
  width: number,
  height: number,
): Uint8Array<ArrayBuffer> => {
  const result = new Uint8Array(indices.length);
  const passes: ReadonlyArray<readonly [number, number]> = [
    [0, 8],
    [4, 8],
    [2, 4],
    [1, 2],
  ];
  let sourceRow = 0;

  for (const [start, step] of passes) {
    for (let y = start; y < height; y += step) {
      const sourceOffset = sourceRow++ * width;
      result.set(indices.subarray(sourceOffset, sourceOffset + width), y * width);
    }
  }
  return result;
};

const readGraphicControl = (reader: ByteReader): GraphicControl => {
  const blockSize = reader.readByte();
  const block = reader.readBytes(blockSize);
  const terminator = reader.readByte();
  if (terminator !== 0 || block.length < 4) {
    throw new Error("Invalid GIF graphic control extension");
  }

  const packed = block[0];
  const hasTransparency = (packed & 0x01) !== 0;
  return {
    disposalMethod: (packed >>> 2) & 0x07,
    delayMs: (block[1] | (block[2] << 8)) * 10,
    transparentIndex: hasTransparency ? block[3] : null,
  };
};

const readApplicationExtension = (
  reader: ByteReader,
): { identifier: string; data: Uint8Array } => {
  const identifierLength = reader.readByte();
  const identifierBytes = reader.readBytes(identifierLength);
  let identifier = "";
  for (const byte of identifierBytes) identifier += String.fromCharCode(byte);
  return { identifier, data: reader.readSubBlocks() };
};

export function decodeGif(buffer: ArrayBuffer | Uint8Array): DecodedGif {
  const reader = new ByteReader(buffer);
  let signature = "";
  for (const byte of reader.readBytes(6)) signature += String.fromCharCode(byte);
  if (signature !== "GIF87a" && signature !== "GIF89a") {
    throw new Error("Invalid GIF signature");
  }

  const width = reader.readUint16();
  const height = reader.readUint16();
  const logicalPixels = width * height;
  if (!width || !height || logicalPixels > MAX_LOGICAL_PIXELS) {
    throw new Error(`Unsupported GIF dimensions: ${width}x${height}`);
  }

  const logicalPacked = reader.readByte();
  const hasGlobalColorTable = (logicalPacked & 0x80) !== 0;
  const globalColorCount = 1 << ((logicalPacked & 0x07) + 1);
  const backgroundColorIndex = reader.readByte();
  reader.readByte(); // Pixel aspect ratio
  const globalColorTable = hasGlobalColorTable
    ? readColorTable(reader, globalColorCount)
    : null;

  const backgroundRgb = getColor(globalColorTable, backgroundColorIndex);
  const canvas = new Uint8ClampedArray(logicalPixels * 4);
  const fullCanvasRect: FrameRect = { left: 0, top: 0, width, height };
  const frames: DecodedGifFrame[] = [];
  let loopCount: number | null = null;
  let graphicControl = defaultGraphicControl();
  let previousControl: GraphicControl | null = null;
  let previousRect: FrameRect | null = null;
  let restoreSnapshot: Uint8ClampedArray<ArrayBuffer> | null = null;

  while (reader.remaining > 0) {
    const marker = reader.readByte();
    if (marker === GIF_TRAILER) break;

    if (marker === EXTENSION_INTRODUCER) {
      const label = reader.readByte();
      if (label === 0xf9) {
        graphicControl = readGraphicControl(reader);
      } else if (label === 0xff) {
        const application = readApplicationExtension(reader);
        if (
          (application.identifier === "NETSCAPE2.0" ||
            application.identifier === "ANIMEXTS1.0") &&
          application.data.length >= 3 &&
          application.data[0] === 1
        ) {
          loopCount = application.data[1] | (application.data[2] << 8);
        }
      } else if (label === 0x01) {
        const headerLength = reader.readByte();
        reader.readBytes(headerLength);
        reader.readSubBlocks();
        graphicControl = defaultGraphicControl();
      } else {
        reader.readSubBlocks();
      }
      continue;
    }

    if (marker !== IMAGE_SEPARATOR) {
      throw new Error(`Unsupported GIF block marker: 0x${marker.toString(16)}`);
    }

    if (previousControl && previousRect) {
      if (previousControl.disposalMethod === 2) {
        const shouldClear =
          previousControl.transparentIndex === backgroundColorIndex;
        fillRect(
          canvas,
          width,
          height,
          previousRect,
          shouldClear || !backgroundRgb
            ? [0, 0, 0, 0]
            : [backgroundRgb[0], backgroundRgb[1], backgroundRgb[2], 255],
        );
      } else if (previousControl.disposalMethod === 3 && restoreSnapshot) {
        canvas.set(restoreSnapshot);
      }
    }

    const rect: FrameRect = {
      left: reader.readUint16(),
      top: reader.readUint16(),
      width: reader.readUint16(),
      height: reader.readUint16(),
    };
    const imagePixels = rect.width * rect.height;
    if (!rect.width || !rect.height || imagePixels > MAX_LOGICAL_PIXELS) {
      throw new Error(`Unsupported GIF frame dimensions: ${rect.width}x${rect.height}`);
    }

    const imagePacked = reader.readByte();
    const hasLocalColorTable = (imagePacked & 0x80) !== 0;
    const isInterlaced = (imagePacked & 0x40) !== 0;
    const localColorCount = 1 << ((imagePacked & 0x07) + 1);
    const colorTable = hasLocalColorTable
      ? readColorTable(reader, localColorCount)
      : globalColorTable;
    if (!colorTable) throw new Error("GIF frame is missing a color table");

    const minimumCodeSize = reader.readByte();
    const compressed = reader.readSubBlocks();
    let indices = decodeGifLzw(minimumCodeSize, compressed, imagePixels);
    if (isInterlaced) indices = deinterlace(indices, rect.width, rect.height);

    if (frames.length === 0) {
      const shouldClear = graphicControl.transparentIndex === backgroundColorIndex;
      if (!shouldClear && backgroundRgb) {
        fillRect(canvas, width, height, fullCanvasRect, [
          backgroundRgb[0],
          backgroundRgb[1],
          backgroundRgb[2],
          255,
        ]);
      }
    }

    restoreSnapshot =
      graphicControl.disposalMethod === 3 ? canvas.slice() : null;

    for (let sourceY = 0; sourceY < rect.height; sourceY++) {
      const targetY = rect.top + sourceY;
      if (targetY < 0 || targetY >= height) continue;

      for (let sourceX = 0; sourceX < rect.width; sourceX++) {
        const targetX = rect.left + sourceX;
        if (targetX < 0 || targetX >= width) continue;

        const colorIndex = indices[sourceY * rect.width + sourceX];
        if (colorIndex === graphicControl.transparentIndex) continue;
        const color = getColor(colorTable, colorIndex);
        if (!color) throw new Error("GIF pixel references a missing palette color");

        const targetOffset = (targetY * width + targetX) * 4;
        canvas[targetOffset] = color[0];
        canvas[targetOffset + 1] = color[1];
        canvas[targetOffset + 2] = color[2];
        canvas[targetOffset + 3] = 255;
      }
    }

    if ((frames.length + 1) * canvas.byteLength > MAX_DECODED_FRAME_BYTES) {
      throw new Error("GIF expands beyond the in-memory frame limit");
    }
    frames.push({
      data: canvas.slice(),
      width,
      height,
      delay: graphicControl.delayMs,
      disposalMethod: graphicControl.disposalMethod,
    });

    previousControl = graphicControl;
    previousRect = rect;
    graphicControl = defaultGraphicControl();
  }

  if (frames.length === 0) throw new Error("GIF contains no image frames");
  return { width, height, loopCount, frames };
}
