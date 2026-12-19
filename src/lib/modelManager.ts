// src/lib/modelManager.ts

import {
  env,
  AutoModel,
  AutoProcessor,
  type PreTrainedModel,
  type DataType,
  type DeviceType,
} from "@huggingface/transformers";
import {
  BEN3_MODEL_ID,
  MODELS,
  MATTING_MODELS,
  DEPTH_MODELS,
} from "../config/models";
import { loadBen3 } from "./ben3";
import type {
  ModelConfig,
  ModelInstance,
  ModelId,
  MattingModelId,
  DepthModelId,
  ModelInstancePropertyKey,
} from "../types";

// ONNX environment settings
const envAny = env as Record<string, any>;
envAny.backends.onnx.wasm.numThreads = navigator?.hardwareConcurrency || 4;
envAny.backends.onnx.wasm.proxy = true;
envAny.backends.onnx.wasm.simd = true;
envAny.allowLocalModels = false;

/**
 * @class ModelSingleton
 * @description Manages Hugging Face model instances, caching them to prevent re-loading.
 */
export class ModelSingleton {
  private static instance: ModelSingleton;
  private mainModel: ModelInstance | undefined;
  private depthModel: ModelInstance | undefined;
  private mattingModel: ModelInstance | undefined;

  private constructor() {}

  public static getInstance(): ModelSingleton {
    if (!ModelSingleton.instance) {
      ModelSingleton.instance = new ModelSingleton();
    }
    return ModelSingleton.instance;
  }

  public getMainModel(): ModelInstance | undefined {
    return this.mainModel;
  }

  public getMattingModel(): ModelInstance | undefined {
    return this.mattingModel;
  }

  public getDepthModel(): ModelInstance | undefined {
    return this.depthModel;
  }

  public getModelConfig(
    modelId: ModelId | MattingModelId | DepthModelId
  ): ModelConfig | undefined {
    if (modelId in MODELS) {
      return MODELS[modelId as ModelId];
    }
    if (modelId in MATTING_MODELS) {
      return MATTING_MODELS[modelId as MattingModelId];
    }
    if (modelId in DEPTH_MODELS) {
      return DEPTH_MODELS[modelId as DepthModelId];
    }
  }

  /**
   * モデルをロード（メインモデルまたは深度モデル）
   * モデルIDに基づいて自動的に適切なモデルタイプを判別します
   */
  public async loadModel(
    propertyKey: ModelInstancePropertyKey,
    modelId: ModelId | MattingModelId | DepthModelId,
    device: DeviceType,
    dtype?: DataType,
    progress_callback?: (progress: any) => void
  ): Promise<ModelInstance | undefined> {
    const modelConfig = this.getModelConfig(modelId);
    if (!modelConfig) {
      throw new Error(`Unknown model ID: ${modelId}`);
    }
    // 未定義またはNoneはモデルをアンロードして終了
    if (!(modelConfig.devices.wasm || modelConfig.devices.webgpu)) {
      await this.unloadModel(propertyKey);
      return;
    }

    // dtypeが指定されていない場合は、デバイスのデフォルトを使用
    dtype ??= modelConfig.devices[device]!.dtype;

    // 同じモデルは再ロードしない
    const modelKey = `${modelId}-${device}-${dtype}`;
    if (this[propertyKey]?.key === modelKey) return;

    // 以前のモデルをアンロードする
    await this.unloadModel(propertyKey);

    // progress_callbackが指定されていない場合は、空のラムダ式を入れる
    progress_callback ??= () => {};

    // モデルとプロセッサをロード
    const modelOptions = {
      device,
      dtype,
      progress_callback: (progress: any) =>
        progress_callback({ ...progress, stage: "loading" }),
    };
    const [model, processor] =
      modelId === BEN3_MODEL_ID
        ? await loadBen3(modelOptions)
        : await Promise.all([
            AutoModel.from_pretrained(modelId, modelOptions),
            AutoProcessor.from_pretrained(modelId),
          ]);

    // Refinerモデルをロード（メインモデルでrefinerConfigがある場合のみ）
    let refinerModel: PreTrainedModel | undefined;
    if (modelConfig.refinerConfig?.modelId) {
      refinerModel = await AutoModel.from_pretrained(
        modelConfig.refinerConfig.modelId,
        {
          device,
          dtype: modelConfig.refinerConfig.dtype,
          progress_callback: (progress: any) =>
            progress_callback({ ...progress, stage: "loading" }),
        }
      );
    }

    // ModelInstanceを作成
    const modelInstance: ModelInstance = {
      id: modelId,
      key: modelKey,
      device,
      dtype,
      model,
      processor,
      refinerModel,
      config: modelConfig,
    };

    // 適切なプロパティに保存
    this[propertyKey] = modelInstance;

    return modelInstance;
  }

  // 以前のモデルをアンロードする
  public async unloadModel(propertyKey: ModelInstancePropertyKey) {
    await this[propertyKey]?.model?.dispose();
    await this[propertyKey]?.refinerModel?.dispose();
    delete this[propertyKey];
  }
}
