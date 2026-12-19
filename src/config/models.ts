// src/config/models.ts
import type { ModelConfig } from "../types";

export const BEN3_MODEL_ID = "PramaLLC/BEN3";

export const MODELS = {
  "OS-Software/InSPyReNet-SwinB-Plus-Ultra-ONNX": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
  [BEN3_MODEL_ID]: {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
  "onnx-community/BEN2-ONNX": {
    devices: {
      webgpu: { dtype: "fp16" },
      wasm: { dtype: "fp16" },
    },
  },
  "onnx-community/MVANet-ONNX": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
  "onnx-community/ISNet-ONNX": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
  "briaai/RMBG-1.4": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
  "onnx-community/ormbg-ONNX": {
    devices: {
      wasm: { dtype: "fp32" },
    },
  },
  "Xenova/modnet": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
  "OS-Software/CartoonSegmentation-Base-ONNX": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
    refinerConfig: {
      dtype: "fp32",
      modelId: "OS-Software/CartoonSegmentation-Refiner-ONNX",
    },
  },
} as const satisfies Record<string, ModelConfig>;

export const MATTING_MODELS = {
  None: {
    devices: {},
  },
  "Xenova/vitmatte-small-composition-1k": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
  "Xenova/vitmatte-small-distinctions-646": {
    devices: {
      webgpu: { dtype: "fp32" },
      wasm: { dtype: "fp32" },
    },
  },
} as const satisfies Record<string, ModelConfig>;

export const DEPTH_MODELS = {
  None: {
    devices: {},
  },
  "onnx-community/depth-anything-v2-small": {
    devices: {
      webgpu: { dtype: "q4f16" },
      wasm: { dtype: "q4f16" },
    },
  },
  "onnx-community/depth-anything-v2-base": {
    devices: {
      webgpu: { dtype: "q4f16" },
      wasm: { dtype: "q4f16" },
    },
  },
  "onnx-community/depth-anything-v2-large": {
    devices: {
      webgpu: { dtype: "q4f16" },
      wasm: { dtype: "q4f16" },
    },
  },
} as const satisfies Record<string, ModelConfig>;
