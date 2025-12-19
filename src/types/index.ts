// src/types/index.ts

import type {
  PreTrainedModel,
  Processor,
  DataType,
  DeviceType,
} from "@huggingface/transformers";
import type { MODELS, MATTING_MODELS, DEPTH_MODELS } from "../config/models";

// モデル設定で使用する型
export type ModelId = keyof typeof MODELS;
export type MattingModelId = keyof typeof MATTING_MODELS;
export type DepthModelId = keyof typeof DEPTH_MODELS;
export type ModelInstancePropertyKey =
  | "mainModel"
  | "mattingModel"
  | "depthModel";

// デバイスごとの設定
export interface DeviceConfig {
  dtype: DataType;
}

// Refinerモデルの設定
export interface RefinerConfig {
  dtype: DataType;
  modelId: string;
}

// モデル設定を定義するインターフェース
export interface ModelConfig {
  devices: Partial<Record<DeviceType, DeviceConfig>>;
  refinerConfig?: RefinerConfig;
}

// ロードされたモデルインスタンスを保持するインターフェース
export interface ModelInstance {
  id: ModelId | MattingModelId | DepthModelId;
  key: string;
  dtype: DataType;
  device: DeviceType;
  model: PreTrainedModel;
  processor: Processor;
  refinerModel?: PreTrainedModel;
  config: ModelConfig;
}

// 背景除去処理の結果を格納するインターフェース
export interface BackgroundRemovalResult {
  blob: Blob;
  transparentDataUrl: string;
  width: number;
  height: number;
  inferenceMs: number;
  type: "image" | "gif" | "video";
  frameCount?: number;
}

// 画像処理のパラメータ
export interface ImgProcUserOptions {
  erosion: number;
  dilation: number;
  alphaStrength: number;
  invertGrayscale: boolean;
  alphaThreshold: number;
  videoFormat: "gif" | "webm";
}

// ヘルパー型: 利用可能なデバイスを取得
export type AvailableDevices<T extends ModelConfig> = keyof T["devices"] &
  DeviceType;

// ファイルの状態を保持するインターフェース
export interface FileInfo {
  id: string;
  file: File;
  type: "image" | "gif" | "video";
  ext: string;
  previewUrl: string;
  result: BackgroundRemovalResult | null;
  status: "pending" | "processing" | "completed" | "error";
  error?: string;
  progress?: { current: number; total: number };
}

// アプリケーションの状態
export type Stage = "loading" | "pending" | "ready" | "processing" | "error";
