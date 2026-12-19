import {
  ImageProcessor,
  PretrainedConfig,
  PreTrainedModel,
  Processor,
  type Tensor,
} from "@huggingface/transformers";
import { BEN3_MODEL_ID } from "../config/models";

// 公式ONNXモデルが内部でImageNet正規化を行うため、RGBを[0, 1]に変換するだけでよい。
export function createBen3Processor(): Processor {
  const imageProcessor = new ImageProcessor({
    size: { width: 1024, height: 1024 },
    resample: 1, // Lanczos
    do_rescale: true,
    do_normalize: false,
  });
  return new Processor({}, { image_processor: imageProcessor }, "");
}

export async function loadBen3(
  options: Parameters<typeof PreTrainedModel.from_pretrained>[1]
) {
  const model = await PreTrainedModel.from_pretrained(BEN3_MODEL_ID, {
    ...options,
    revision: "65375e59851e9ce58ca5033bfa44f4ff75aa00d5",
    config: new PretrainedConfig({ model_type: "custom" }),
    subfolder: "",
    model_file_name: "ben3",
    session_options: { freeDimensionOverrides: { batch: 1 } },
  });
  return [model, createBen3Processor()] as const;
}

// 1フレームずつ推論し、最高スコアのマスクを [1, H, W] で返す。
export function selectBen3Mask({
  masks,
  scores,
}: Record<string, Tensor>): Tensor {
  if (
    masks?.dims.length !== 4 ||
    masks.dims[0] !== 1 ||
    masks.dims[1] !== 3 ||
    scores?.dims.length !== 2 ||
    scores.dims[0] !== 1 ||
    scores.dims[1] !== masks.dims[1]
  ) {
    throw new Error("Expected BEN3 masks [1, 3, H, W] and scores [1, 3].");
  }
  const best = Number(scores.argmax().item());
  return masks.squeeze(0).slice([best, best + 1]);
}
