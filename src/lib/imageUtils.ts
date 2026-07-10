// src/lib/imageUtils.ts
import { RawImage } from "@huggingface/transformers";

// バイリニア補間（Float32Array版）
export function bilinearResizeFloat(
  srcData: Float32Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number
): Float32Array {
  const dstData = new Float32Array(dstWidth * dstHeight);
  const xRatio = srcWidth / dstWidth;
  const yRatio = srcHeight / dstHeight;

  // Horizontal source positions are identical for every row. Precomputing them
  // avoids repeated division/floor/min work for every destination pixel.
  const x1ByDst = new Int32Array(dstWidth);
  const x2ByDst = new Int32Array(dstWidth);
  const xWeightByDst = new Float32Array(dstWidth);
  for (let dstX = 0; dstX < dstWidth; dstX++) {
    const srcX = dstX * xRatio;
    const x1 = Math.floor(srcX);
    x1ByDst[dstX] = x1;
    x2ByDst[dstX] = Math.min(x1 + 1, srcWidth - 1);
    xWeightByDst[dstX] = srcX - x1;
  }

  for (let dstY = 0; dstY < dstHeight; dstY++) {
    const srcY = dstY * yRatio;
    const y1 = Math.floor(srcY);
    const y2 = Math.min(y1 + 1, srcHeight - 1);
    const dy = srcY - y1;
    const srcRow1 = y1 * srcWidth;
    const srcRow2 = y2 * srcWidth;
    const dstRow = dstY * dstWidth;

    for (let dstX = 0; dstX < dstWidth; dstX++) {
      const x1 = x1ByDst[dstX];
      const x2 = x2ByDst[dstX];
      const dx = xWeightByDst[dstX];
      const top = srcData[srcRow1 + x1] * (1 - dx) + srcData[srcRow1 + x2] * dx;
      const bottom =
        srcData[srcRow2 + x1] * (1 - dx) + srcData[srcRow2 + x2] * dx;
      dstData[dstRow + dstX] = top * (1 - dy) + bottom * dy;
    }
  }
  return dstData;
}

// バイリニア補間（Uint8Array版）
export function bilinearResize(
  srcData: Float32Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number
): Uint8Array {
  const floatData = bilinearResizeFloat(
    srcData,
    srcWidth,
    srcHeight,
    dstWidth,
    dstHeight
  );
  const dstData = new Uint8Array(dstWidth * dstHeight);
  for (let i = 0; i < floatData.length; i++) {
    dstData[i] = Math.round(Math.max(0, Math.min(1, floatData[i])) * 255);
  }
  return dstData;
}

// マスクをスケールアップ
export function scaleUpMask(
  maskData: Float32Array,
  maskWidth: number,
  //maskHeight: number,
  originalWidth: number,
  originalHeight: number,
  padTop: number,
  padLeft: number,
  resizedWidth: number,
  resizedHeight: number
): Float32Array {
  // パディングを除去
  const unpaddedData = new Float32Array(resizedWidth * resizedHeight);
  for (let y = 0; y < resizedHeight; y++) {
    for (let x = 0; x < resizedWidth; x++) {
      const srcY = y + padTop;
      const srcX = x + padLeft;
      unpaddedData[y * resizedWidth + x] = maskData[srcY * maskWidth + srcX];
    }
  }
  // 元のサイズにリサイズ
  return bilinearResizeFloat(
    unpaddedData,
    resizedWidth,
    resizedHeight,
    originalWidth,
    originalHeight
  );
}

// 画像をリサイズ＆パディング
export function resizeAndPad(
  imageData: Uint8Array,
  width: number,
  height: number,
  channels: number,
  targetSize: number,
  paddingMode: "center" | "top-left" = "center"
): {
  data: Float32Array;
  resizedWidth: number;
  resizedHeight: number;
  padTop: number;
  padBottom: number;
  padLeft: number;
  padRight: number;
  originalWidth: number;
  originalHeight: number;
} {
  const originalWidth = width;
  const originalHeight = height;

  // リサイズ比率を計算
  const resizeRatio = targetSize / Math.max(height, width);
  let resizedWidth = width;
  let resizedHeight = height;

  if (resizeRatio < 1) {
    resizedWidth = Math.round(width * resizeRatio);
    resizedHeight = Math.round(height * resizeRatio);
  }

  // パディングを計算
  let padTop = 0,
    padBottom = 0,
    padLeft = 0,
    padRight = 0;

  if (paddingMode === "center") {
    padTop = padBottom = Math.floor((targetSize - resizedHeight) / 2);
    padLeft = padRight = Math.floor((targetSize - resizedWidth) / 2);
  } else {
    padBottom = targetSize - resizedHeight;
    padRight = targetSize - resizedWidth;
  }

  // リサイズ
  const resizedData = new Uint8Array(resizedWidth * resizedHeight * channels);
  for (let c = 0; c < channels; c++) {
    const channelSrc = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
      channelSrc[i] = imageData[i * channels + c] / 255.0;
    }
    const channelResized = bilinearResizeFloat(
      channelSrc,
      width,
      height,
      resizedWidth,
      resizedHeight
    );
    for (let i = 0; i < resizedWidth * resizedHeight; i++) {
      resizedData[i * channels + c] = Math.round(channelResized[i] * 255);
    }
  }

  // パディング
  const paddedData = new Float32Array(targetSize * targetSize * channels);
  for (let y = 0; y < resizedHeight; y++) {
    for (let x = 0; x < resizedWidth; x++) {
      const srcIdx = (y * resizedWidth + x) * channels;
      const dstY = y + padTop;
      const dstX = x + padLeft;
      const dstIdx = (dstY * targetSize + dstX) * channels;
      for (let c = 0; c < channels; c++) {
        paddedData[dstIdx + c] = resizedData[srcIdx + c] / 255.0;
      }
    }
  }

  return {
    data: paddedData,
    resizedWidth,
    resizedHeight,
    padTop,
    padBottom,
    padLeft,
    padRight,
    originalWidth,
    originalHeight,
  };
}

// 画像を重ねる（アルファブレンディング）
export function overlayImages(
  baseImage: RawImage,
  overlayImage: RawImage,
  alpha: number = 0.5
): RawImage {
  const width = baseImage.width;
  const height = baseImage.height;

  // 新しい画像データを作成
  const resultData = new Uint8ClampedArray(baseImage.data.length);

  for (let i = 0; i < baseImage.data.length; i += 4) {
    // RGB各チャンネルをブレンド
    resultData[i] =
      baseImage.data[i] * (1 - alpha) + overlayImage.data[i] * alpha;
    resultData[i + 1] =
      baseImage.data[i + 1] * (1 - alpha) + overlayImage.data[i + 1] * alpha;
    resultData[i + 2] =
      baseImage.data[i + 2] * (1 - alpha) + overlayImage.data[i + 2] * alpha;
    resultData[i + 3] = 255; // アルファチャンネル
  }

  return new RawImage(resultData, width, height, 4);
}

// 規定ピクセル数を超えていたらリサイズ＆32の倍数にパディング
export async function optimizeImageSize(img: RawImage): Promise<RawImage> {
  // 32の倍数に切り上げ
  let newWidth = Math.ceil(img.width / 32) * 32;
  let newHeight = Math.ceil(img.height / 32) * 32;

  // ピクセル数が規定値を超えているかチェック
  const maxPixelNum = 2073600;
  const currentPixelNum = newWidth * newHeight;

  if (currentPixelNum > maxPixelNum) {
    // スケールダウンが必要な場合
    // 面積の比率から、幅・高さの比率(平方根)を計算
    const scale = Math.sqrt(maxPixelNum / currentPixelNum);

    // 新しいサイズを計算し、32の倍数に切り捨て
    newWidth = Math.floor((newWidth * scale) / 32) * 32;
    newHeight = Math.floor((newHeight * scale) / 32) * 32;
  }

  // 元のサイズと同じなら、リサイズ不要
  if (newWidth === img.width && newHeight === img.height) {
    return img;
  }

  return img.resize(newWidth, newHeight);
}

export function generateTrimap(
  mask: RawImage,
  erosionSize: number = 10,
  dilationSize: number = 20
): RawImage {
  const { width, height, data } = mask;
  const trimap = new Uint8Array(width * height);

  // マスクを2値化（0 or 255）
  const binaryMask = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) {
    binaryMask[i] = data[i] > 127 ? 255 : 0;
  }

  // Erosion（収縮）- 確実な前景領域
  const eroded = morphologyOp(binaryMask, width, height, erosionSize, "erode");

  // Dilation（膨張）- 確実な背景領域の境界
  const dilated = morphologyOp(
    binaryMask,
    width,
    height,
    dilationSize,
    "dilate"
  );

  // Trimapを構築
  for (let i = 0; i < trimap.length; i++) {
    if (eroded[i] === 255) {
      trimap[i] = 255; // 確実に前景
    } else if (dilated[i] === 0) {
      trimap[i] = 0; // 確実に背景
    } else {
      trimap[i] = 128; // 不明領域（境界）
    }
  }

  return new RawImage(trimap, width, height, 1);
}

// 二値画像向けの分離可能なモルフォロジー演算
function morphologyOp(
  image: Uint8Array,
  width: number,
  height: number,
  kernelSize: number,
  operation: "erode" | "dilate"
): Uint8Array {
  // スライディングウィンドウ内の前景数だけを更新することで、カーネル
  // サイズに依存する内側ループをなくし、各パスを O(width * height) にする。
  const temp = new Uint8Array(image.length);
  const result = new Uint8Array(image.length);
  const half = Math.floor(kernelSize / 2);
  const isErode = operation === "erode";

  // 水平パス
  for (let y = 0; y < height; y++) {
    const rowStart = y * width;
    let windowStart = 0;
    let windowEnd = -1;
    let foregroundCount = 0;

    for (let x = 0; x < width; x++) {
      const xStart = Math.max(0, x - half);
      const xEnd = Math.min(width - 1, x + half);

      while (windowEnd < xEnd) {
        windowEnd++;
        if (image[rowStart + windowEnd] !== 0) foregroundCount++;
      }
      while (windowStart < xStart) {
        if (image[rowStart + windowStart] !== 0) foregroundCount--;
        windowStart++;
      }

      const windowSize = xEnd - xStart + 1;
      temp[rowStart + x] = isErode
        ? foregroundCount === windowSize
          ? 255
          : 0
        : foregroundCount > 0
          ? 255
          : 0;
    }
  }

  // 垂直パス
  for (let x = 0; x < width; x++) {
    let windowStart = 0;
    let windowEnd = -1;
    let foregroundCount = 0;

    for (let y = 0; y < height; y++) {
      const yStart = Math.max(0, y - half);
      const yEnd = Math.min(height - 1, y + half);

      while (windowEnd < yEnd) {
        windowEnd++;
        if (temp[windowEnd * width + x] !== 0) foregroundCount++;
      }
      while (windowStart < yStart) {
        if (temp[windowStart * width + x] !== 0) foregroundCount--;
        windowStart++;
      }

      const windowSize = yEnd - yStart + 1;
      result[y * width + x] = isErode
        ? foregroundCount === windowSize
          ? 255
          : 0
        : foregroundCount > 0
          ? 255
          : 0;
    }
  }

  return result;
}
