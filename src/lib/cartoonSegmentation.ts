// src/lib/cartoonSegmentation.ts

import {
  RawImage,
  Tensor,
  type PreTrainedModel,
} from "@huggingface/transformers";
import type { ModelInstance } from "../types";
import { scaleUpMask, resizeAndPad, bilinearResizeFloat } from "./imageUtils";

// Refinerでマスクを精緻化（CartoonSegmentationモデル専用）
async function refineMask(
  image: RawImage,
  baseMask: Float32Array,
  baseMaskWidth: number,
  baseMaskHeight: number,
  refinerModel: PreTrainedModel
): Promise<{ data: Float32Array; width: number; height: number }> {
  const targetSize = 720;
  const {
    width: origWidth,
    height: origHeight,
    data: imageData,
    channels,
  } = image;

  const {
    data: resizedImageData,
    resizedWidth,
    resizedHeight,
    padTop,
    padLeft,
    originalWidth,
    originalHeight,
  } = resizeAndPad(
    imageData as Uint8Array<ArrayBuffer>,
    origWidth,
    origHeight,
    Math.min(channels, 3),
    targetSize,
    "top-left"
  );

  const resizedBaseMask = bilinearResizeFloat(
    baseMask,
    baseMaskWidth,
    baseMaskHeight,
    resizedWidth,
    resizedHeight
  );

  const paddedMaskData = new Float32Array(targetSize * targetSize);
  for (let y = 0; y < resizedHeight; y++) {
    for (let x = 0; x < resizedWidth; x++) {
      const srcIdx = y * resizedWidth + x;
      const dstY = y + padTop;
      const dstX = x + padLeft;
      const dstIdx = dstY * targetSize + dstX;
      paddedMaskData[dstIdx] = resizedBaseMask[srcIdx];
    }
  }

  const input = new Float32Array(4 * targetSize * targetSize);
  for (let i = 0; i < targetSize * targetSize; i++) {
    input[i] = resizedImageData[i * 3]; // R
    input[targetSize * targetSize + i] = resizedImageData[i * 3 + 1]; // G
    input[targetSize * targetSize * 2 + i] = resizedImageData[i * 3 + 2]; // B
    input[targetSize * targetSize * 3 + i] = paddedMaskData[i]; // Mask
  }

  const inputTensor = new Tensor("float32", input, [
    1,
    4,
    targetSize,
    targetSize,
  ]);
  const { inputNames, outputNames } = refinerModel.sessions.model;
  const refinerInputs: Record<string, any> = {};
  refinerInputs[inputNames[0]] = inputTensor;

  const refinerOutputs = await refinerModel(refinerInputs);
  let refinedMask = refinerOutputs[outputNames[0]];

  if (refinedMask.dims.length === 4) {
    refinedMask = refinedMask.squeeze(0).squeeze(0);
  } else if (refinedMask.dims.length === 3) {
    refinedMask = refinedMask.squeeze(0);
  }

  const finalMaskData = scaleUpMask(
    refinedMask.data,
    targetSize,
    originalWidth,
    originalHeight,
    padTop,
    padLeft,
    resizedWidth,
    resizedHeight
  );

  return {
    data: finalMaskData,
    width: origWidth,
    height: origHeight,
  };
}

/**
 * CartoonSegmentationモデルのマスク処理
 */
export async function processCartoonSegmentation(
  image: RawImage,
  modelInstance: ModelInstance
): Promise<RawImage> {
  const { model, processor, refinerModel, config } = modelInstance;
  const { inputNames } = model.sessions.model;
  const { width: origWidth, height: origHeight } = image;

  console.log("Processing CartoonSegmentation model");

  const inputs = await processor(image);
  const modelInputs: Record<string, any> = {
    [inputNames[0]]: inputs.pixel_values,
  };
  const outputs = await model(modelInputs);

  const dets = outputs.dets;
  const masks: Tensor = outputs.masks;

  if (!dets || !masks) {
    throw new Error(`Output keys not found`);
  }

  const detsData = dets.data;
  const masksData = masks.dims[0] === 1 ? masks.squeeze(0) : masks;

  const numInstances = masksData.dims[0];
  const maskH = masksData.dims[1];
  const maskW = masksData.dims[2];
  const instanceThreshold = 0.2;
  const validMasks: Float32Array[] = [];

  for (let i = 0; i < numInstances; i++) {
    const score = detsData[i * 5 + 4];
    if (score < instanceThreshold) continue;

    const instanceMaskData = new Float32Array(maskH * maskW);
    for (let j = 0; j < maskH * maskW; j++) {
      instanceMaskData[j] = masksData.data[i * maskH * maskW + j];
    }

    let finalMask: Float32Array;
    if (refinerModel && config.refinerConfig) {
      try {
        const refined = await refineMask(
          image,
          instanceMaskData,
          maskW,
          maskH,
          refinerModel
        );
        finalMask = refined.data;
      } catch (e) {
        console.warn(
          `Refiner failed for instance ${i + 1}, using base mask:`,
          e
        );
        finalMask = instanceMaskData;
      }
    } else {
      finalMask = instanceMaskData;
    }
    validMasks.push(finalMask);
  }

  if (validMasks.length === 0) {
    throw new Error("No anime images were detected");
  }

  const mergedMask = new Uint8ClampedArray(origWidth * origHeight).fill(0);
  for (const mask of validMasks) {
    for (let i = 0; i < mask.length; i++) {
      mergedMask[i] = Math.max(mergedMask[i], mask[i] * 255);
    }
  }

  return new RawImage(mergedMask, origWidth, origHeight, 1);
}
