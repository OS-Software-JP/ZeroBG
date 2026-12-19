// src/lib/coreProcessor.ts

import { RawImage, Tensor } from "@huggingface/transformers";
import { BEN3_MODEL_ID } from "../config/models";
import type { ModelInstance, ImgProcUserOptions } from "../types";
import { selectBen3Mask } from "./ben3";
import { optimizeImageSize, overlayImages, generateTrimap } from "./imageUtils";
import { ModelSingleton } from "./modelManager";
import { processCartoonSegmentation } from "./cartoonSegmentation";

/**
 * モデル推論を実行し、RawImageなマスクを返すヘルパー関数
 */
async function runInferenceAndProcess(
  image: RawImage,
  modelInstance: ModelInstance
): Promise<RawImage> {
  const { model, processor } = modelInstance;
  const { inputNames, outputNames } = model.sessions.model;

  const inputs = await processor(image);
  const modelInputs: Record<string, any> = {
    [inputNames[0]]: inputs.pixel_values,
  };

  const outputs = await model(modelInputs);
  let mask: Tensor =
    modelInstance.id === BEN3_MODEL_ID
      ? selectBen3Mask(outputs)
      : outputs[outputNames[0]];

  if (!mask) {
    throw new Error(
      `Output key '${outputNames[0]}' not found in model outputs`
    );
  }

  // マスクの次元を調整
  if (mask.dims.length === 4) {
    mask = mask.squeeze(0);
  }

  // Uint8にキャスト
  mask = mask.mul_(255).clamp_(0, 255).round_().to("uint8");

  return RawImage.fromTensor(mask);
}

// 背景除去を実行する関数
export async function removeBackground(
  origImg: RawImage,
  options: ImgProcUserOptions
): Promise<RawImage> {
  const modelManager = ModelSingleton.getInstance();
  const modelInstance = modelManager.getMainModel();
  const mattingInstance = modelManager.getMattingModel();
  const depthInstance = modelManager.getDepthModel();
  if (!modelInstance) throw new Error("Model is not initialized.");

  // 大きすぎる場合などは事前にリサイズ
  const resizedImg = await optimizeImageSize(origImg);

  // 入力画像に深度推定画像を合成する
  let blendedImage = resizedImg;
  const alpha = options.alphaStrength / 100;
  const invert = options.invertGrayscale;

  if (depthInstance && alpha !== 0) {
    const { model, processor } = depthInstance;

    const imageData = await processor(resizedImg);
    const { predicted_depth } = await model(imageData);

    const depthMapData = predicted_depth.data;
    let minDepth = Infinity;
    let maxDepth = -Infinity;
    for (let i = 0; i < depthMapData.length; ++i) {
      minDepth = Math.min(minDepth, depthMapData[i]);
      maxDepth = Math.max(maxDepth, depthMapData[i]);
    }
    const depthTensor: Tensor = predicted_depth
      .sub_(minDepth)
      .div_((maxDepth - minDepth) * (invert ? -1 : 1))
      .add(invert ? 1 : 0)
      .clamp_(0, 1)
      .mul_(255)
      .round_()
      .to("uint8");

    const depthImg = await RawImage.fromTensor(depthTensor).resize(
      resizedImg.width,
      resizedImg.height
    );

    blendedImage = overlayImages(
      resizedImg.rgba(),
      depthImg.rgba(),
      Math.abs(alpha)
    );
  }

  const { id } = modelInstance;

  // CartoonSegmentationモデルまたはメインモデルでマスクを取得
  let maskData: RawImage;
  if (id.includes("CartoonSegmentation")) {
    maskData = await processCartoonSegmentation(blendedImage, modelInstance);
  } else {
    maskData = await runInferenceAndProcess(blendedImage, modelInstance);
  }

  // マスクをリサイズ
  maskData = await maskData.resize(resizedImg.width, resizedImg.height);

  // マッティング処理
  if (mattingInstance) {
    const trimap = generateTrimap(maskData, options.erosion, options.dilation);

    // モデルとプロセッサをロード
    const { model, processor } = mattingInstance;

    // Predict alpha matte
    const inputs = await processor(blendedImage.rgb(), trimap);
    const { alphas } = await model(inputs);

    // Convert float (0-1) alpha matte to uint8 (0-255)
    const alphaChannel: Tensor = alphas
      .squeeze(0)
      .mul_(255)
      .clamp_(0, 255)
      .round_()
      .to("uint8");

    maskData = RawImage.fromTensor(alphaChannel);
  }

  // 最終的なマスクを元の画像サイズにリサイズ
  maskData = await maskData.resize(origImg.width, origImg.height);

  // 元画像とマスクを結合してRGBA画像を生成
  return origImg.putAlpha(maskData);
}
