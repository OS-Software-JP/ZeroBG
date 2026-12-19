import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DeviceType } from "@huggingface/transformers";
import "./App.css";

import { MODELS, MATTING_MODELS, DEPTH_MODELS } from "./config/models";
import type {
  BackgroundRemovalResult,
  DepthModelId,
  FileInfo,
  ImgProcUserOptions,
  MattingModelId,
  ModelId,
  Stage,
} from "./types";
import UploadDropzone from "@/components/UploadDropzone";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { NumberInput } from "@/components/ui/number-input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Download,
  ImagePlus,
  Loader2,
  Moon,
  Play,
  RotateCw,
  Sun,
  Trash2,
  X as XIcon,
} from "lucide-react";

import exampleImageUrl from "./assets/sample.jpg";
import { useTheme } from "./hooks/useTheme";

const modelIds = Object.keys(MODELS) as ModelId[];
const mattingModelIds = Object.keys(MATTING_MODELS) as MattingModelId[];
const depthModelIds = Object.keys(DEPTH_MODELS) as DepthModelId[];

// Media previews pull in the video/GIF pipeline, so load them only after a file
// has been selected. Processing and ZIP modules are similarly imported at the
// point of use below to keep the initial page lightweight.
const MediaFileCard = lazy(() => import("@/components/MediaFileCard"));
const MediaComparisonSlider = lazy(
  () => import("@/components/MediaComparisonSlider"),
);

const INITIAL_OPTIONS: ImgProcUserOptions = {
  erosion: 10,
  dilation: 20,
  alphaStrength: 20,
  invertGrayscale: false,
  alphaThreshold: 127,
  videoFormat: "gif",
};

const formatModelLabel = (id: string) =>
  (id.match(/\/(.+)/)?.[1] ?? id).replace(/-ONNX$/, "");

const outputExtensions = { gif: "gif", image: "png", video: "webm" };

const createFileInfo = (file: File): FileInfo => {
  const type =
    file.type === "image/gif"
      ? "gif"
      : file.type.startsWith("image/")
        ? "image"
        : "video";
  return {
    id: `${Date.now()}-${Math.random()}`,
    file,
    type,
    ext: outputExtensions[type],
    previewUrl: URL.createObjectURL(file),
    result: null,
    status: "pending",
  };
};

const revokeFileUrls = (file: FileInfo) => {
  URL.revokeObjectURL(file.previewUrl);
  if (file.result) URL.revokeObjectURL(file.result.transparentDataUrl);
};

function App() {
  const { theme, toggleTheme } = useTheme();

  const [modelId, setModelId] = useState<ModelId>(modelIds[0]);
  const [mattingModelId, setMattingModelId] = useState<MattingModelId>(
    mattingModelIds[0],
  );
  const [depthModelId, setDepthModelId] = useState<DepthModelId>(
    depthModelIds[0],
  );
  const [device, setDevice] = useState<DeviceType>("webgpu");
  const [options, setOptions] = useState<ImgProcUserOptions>(INITIAL_OPTIONS);
  const [mediaFiles, setMediaFiles] = useState<FileInfo[]>([]);
  const [previewFile, setPreviewFile] = useState<FileInfo | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [message, setMessage] = useState("Pending");
  const [stage, setStage] = useState<Stage>("pending");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  const pendingFiles = useMemo(
    () => mediaFiles.filter((file) => file.status !== "completed"),
    [mediaFiles],
  );

  const isProcessing = stage === "loading" || stage === "processing";
  const isReady = stage === "ready";
  const uploadDisabled = !isReady && stage !== "pending";
  const runDisabled = !isReady || pendingFiles.length === 0;
  const statusMessage = errorMsg ?? message;

  const availableDevices = useMemo(
    () => Object.keys(MODELS[modelId].devices) as DeviceType[],
    [modelId],
  );

  useEffect(() => {
    if (!availableDevices.includes(device)) {
      const firstAvailableDevice = availableDevices[0];
      if (firstAvailableDevice) setDevice(firstAvailableDevice);
    }
  }, [availableDevices, device]);

  useEffect(() => {
    if (isProcessing) return;
    if (pendingFiles.length === 0) {
      setStage("pending");
      setMessage("Pending");
      setIsCancelling(false);
      return;
    }

    setStage("ready");
    setMessage("Ready");
  }, [pendingFiles, isProcessing]);

  const updateMediaFile = useCallback(
    (id: string, updates: Partial<FileInfo>) => {
      setMediaFiles((prev) =>
        prev.map((file) => (file.id === id ? { ...file, ...updates } : file)),
      );
    },
    [],
  );

  const resetFileStatus = useCallback(() => {
    setMediaFiles((prev) => {
      for (const file of prev) {
        if (file.result) URL.revokeObjectURL(file.result.transparentDataUrl);
      }
      return prev.map((file) => ({
        ...file,
        status: "pending",
        result: null,
        error: undefined,
        progress: undefined,
      }));
    });
    setPreviewFile(null);
  }, []);

  const inference = useCallback(
    async (
      file: FileInfo,
      userOptions: ImgProcUserOptions,
      signal: AbortSignal,
    ): Promise<BackgroundRemovalResult> => {
      setStage("processing");
      setMessage("Processing...");
      try {
        signal.throwIfAborted();
        const { processGif, processImage, processVideo } = await import(
          "./lib/fileHandlers"
        );
        signal.throwIfAborted();

        if (file.file.type.startsWith("image/gif")) {
          return await processGif(file.file, userOptions, signal, (progress) =>
            updateMediaFile(file.id, { progress: progress || undefined }),
          );
        }
        if (file.file.type.startsWith("video/")) {
          return await processVideo(
            file.file,
            userOptions,
            signal,
            (progress) =>
              updateMediaFile(file.id, { progress: progress || undefined }),
          );
        }
        return await processImage(file.file, userOptions, signal);
      } finally {
        setIsCancelling(false);
        setStage("ready");
        setMessage("Ready");
      }
    },
    [updateMediaFile],
  );

  const addFiles = useCallback(
    (files: File[]) => {
      if (uploadDisabled) return;

      const accepted = files.filter((file) =>
        /image\/|video\//.test(file.type),
      );
      if (!accepted.length) return;

      const newFiles = accepted.map(createFileInfo);
      setMediaFiles((prev) => [...prev, ...newFiles]);
      setErrorMsg(null);
    },
    [uploadDisabled],
  );

  const handleCancel = useCallback(() => {
    if (!abortControllerRef.current) return;

    setIsCancelling(true);
    abortControllerRef.current.abort();
    setMessage("Cancelling...");

    setMediaFiles((prev) =>
      prev.map((file) =>
        file.status !== "completed"
          ? { ...file, status: "pending", progress: undefined }
          : file,
      ),
    );
  }, []);

  const handleRunAll = useCallback(
    async (targets?: FileInfo[]) => {
      abortControllerRef.current = new AbortController();
      const signal = abortControllerRef.current.signal;

      setStage("loading");
      setMessage("Loading model...");
      setErrorMsg(null);

      try {
        signal.throwIfAborted();

        const createLoadingCallback = (label: string) => (progress: any) => {
          signal.throwIfAborted();
          if (progress.status !== "progress") return;

          const loaded = (progress.loaded / 1024 / 1024).toFixed(1);
          const total = (progress.total / 1024 / 1024).toFixed(1);
          const percent = ((progress.loaded / progress.total) * 100).toFixed(0);
          setMessage(
            `Loading ${label}... ${progress.file} ${loaded} MB / ${total} MB (${percent}%)`,
          );
        };

        const { ModelSingleton } = await import("./lib/modelManager");
        signal.throwIfAborted();
        const manager = ModelSingleton.getInstance();
        await manager.loadModel(
          "mainModel",
          modelId,
          device,
          undefined,
          createLoadingCallback("model"),
        );
        signal.throwIfAborted();
        await manager.loadModel(
          "mattingModel",
          mattingModelId,
          device,
          undefined,
          createLoadingCallback("matting model"),
        );
        signal.throwIfAborted();
        await manager.loadModel(
          "depthModel",
          depthModelId,
          device,
          undefined,
          createLoadingCallback("depth model"),
        );
        signal.throwIfAborted();
        setStage("ready");
        setMessage("Ready");
      } catch (error) {
        abortControllerRef.current = null;
        setIsCancelling(false);
        if (error instanceof DOMException && error.name === "AbortError") {
          setStage("ready");
          setMessage("Cancelled");
        } else {
          setStage("error");
          setErrorMsg(error instanceof Error ? error.message : String(error));
        }
        return;
      }

      const runOptions = { ...options };
      const list =
        targets ?? mediaFiles.filter((file) => file.status !== "completed");

      for (const file of list) {
        try {
          signal.throwIfAborted();
          updateMediaFile(file.id, {
            status: "processing",
            error: undefined,
          });

          const result = await inference(file, runOptions, signal);
          updateMediaFile(file.id, {
            result,
            ext: outputExtensions[result.type],
            status: "completed",
            progress: undefined,
          });
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            updateMediaFile(file.id, {
              status: "pending",
              progress: undefined,
            });
            break;
          }

          console.error(error);
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          updateMediaFile(file.id, {
            status: "error",
            error: errorMessage,
            progress: undefined,
          });
        }
      }

      if (!signal.aborted) {
        abortControllerRef.current = null;
      }
    },
    [
      device,
      depthModelId,
      inference,
      mattingModelId,
      mediaFiles,
      modelId,
      options,
      updateMediaFile,
    ],
  );

  const handleReRun = useCallback(() => {
    resetFileStatus();
    handleRunAll(mediaFiles);
  }, [handleRunAll, mediaFiles, resetFileStatus]);

  const handleRemoveFile = useCallback((id: string) => {
    setMediaFiles((prev) => {
      const removed = prev.find((file) => file.id === id);
      if (removed) revokeFileUrls(removed);
      return prev.filter((file) => file.id !== id);
    });
    setPreviewFile((current) => (current?.id === id ? null : current));
  }, []);

  const handleClearAll = useCallback(() => {
    mediaFiles.forEach(revokeFileUrls);
    setMediaFiles([]);
    setPreviewFile(null);
    setErrorMsg(null);
  }, [mediaFiles]);

  const handleLoadExample = useCallback(async () => {
    try {
      const response = await fetch(exampleImageUrl);
      const blob = await response.blob();
      const file = new File([blob], "sample.jpg", { type: "image/jpeg" });
      addFiles([file]);
    } catch (error) {
      console.error("Failed to load example image:", error);
    }
  }, [addFiles]);

  const hasCompletedFiles = mediaFiles.some(
    (file) => file.status === "completed",
  );
  const completedCount = mediaFiles.filter(
    (file) => file.status === "completed",
  ).length;

  const handleDownloadZip = useCallback(async () => {
    const completed = mediaFiles.filter((file) => file.result);
    if (!completed.length) return;

    const { BlobWriter, ZipWriter } = await import("@zip.js/zip.js");
    const zipWriter = new ZipWriter(new BlobWriter("application/zip"));
    for (const file of completed) {
      if (!file.result) continue;
      const filename = `${file.file.name.replace(/\.[^/.]+$/, "")}_rmbg.${
        file.ext
      }`;
      await zipWriter.add(filename, file.result.blob.stream());
    }

    const zipBlob = await zipWriter.close();
    const url = URL.createObjectURL(zipBlob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "background_removed.zip";
    link.click();
    URL.revokeObjectURL(url);
  }, [mediaFiles]);

  const handleInvertChange = useCallback((checked: boolean) => {
    setOptions((prev) => ({ ...prev, invertGrayscale: checked }));
  }, []);

  const handleVideoFormatChange = useCallback((value: string) => {
    setOptions((prev) => ({
      ...prev,
      videoFormat: value as ImgProcUserOptions["videoFormat"],
    }));
  }, []);

  const disableAlphaThreshold = options.videoFormat !== "gif";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <main className="mx-auto flex max-w-7xl flex-col gap-8 px-4 py-0 sm:px-6 lg:px-8">
        <header className="relative text-center">
          <div className="absolute right-0 top-0 flex items-center gap-2">
            <Button
              size="icon"
              variant="ghost"
              className="rounded-full"
              aria-label="Toggle color mode"
              onClick={toggleTheme}
            >
              {theme === "dark" ? (
                <Sun className="h-5 w-5" />
              ) : (
                <Moon className="h-5 w-5" />
              )}
            </Button>

            <Button
              asChild
              size="icon"
              variant="ghost"
              className="rounded-full text-foreground/80 hover:text-foreground"
            >
              <a
                href="https://github.com/OS-Software-JP/ZeroBG"
                aria-label="GitHub repository"
              >
                <svg
                  height="32"
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  version="1.1"
                  width="32"
                  data-view-component="true"
                  fill="currentColor"
                >
                  <path d="M12 1C5.923 1 1 5.923 1 12c0 4.867 3.149 8.979 7.521 10.436.55.096.756-.233.756-.522 0-.262-.013-1.128-.013-2.049-2.764.509-3.479-.674-3.699-1.292-.124-.317-.66-1.293-1.127-1.554-.385-.207-.936-.715-.014-.729.866-.014 1.485.797 1.691 1.128.99 1.663 2.571 1.196 3.204.907.096-.715.385-1.196.701-1.471-2.448-.275-5.005-1.224-5.005-5.432 0-1.196.426-2.186 1.128-2.956-.111-.275-.496-1.402.11-2.915 0 0 .921-.288 3.024 1.128a10.193 10.193 0 0 1 2.75-.371c.936 0 1.871.123 2.75.371 2.104-1.43 3.025-1.128 3.025-1.128.605 1.513.221 2.64.111 2.915.701.77 1.127 1.747 1.127 2.956 0 4.222-2.571 5.157-5.019 5.432.399.344.743 1.004.743 2.035 0 1.471-.014 2.654-.014 3.025 0 .289.206.632.756.522C19.851 20.979 23 16.854 23 12c0-6.077-4.922-11-11-11Z"></path>
                </svg>
              </a>
            </Button>
          </div>

          <h1 className="pb-2 pt-6 text-3xl font-bold tracking-tight sm:text-5xl">
            ZeroBG
          </h1>
          <p className="text-sm text-muted-foreground">
            Powered by{" "}
            <a
              href="https://github.com/huggingface/transformers.js"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Transformers.js
            </a>{" "}
            running in your browser
          </p>
        </header>

        <Card className="border-muted/40">
          <CardHeader>
            <CardTitle>
              <div className="flex items-center justify-between">
                <span className="text-lg">Settings</span>
                <span className="text-sm">
                  Status:{" "}
                  <span
                    className={`text-sm font-semibold ${
                      stage === "error"
                        ? "text-rose-600"
                        : stage === "ready"
                          ? "text-emerald-600"
                          : "text-slate-500"
                    }`}
                  >
                    {statusMessage}
                  </span>
                </span>
              </div>
            </CardTitle>
          </CardHeader>

          <CardContent className="space-y-6">
            <fieldset disabled={uploadDisabled}>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-end">
                {[
                  {
                    id: "model",
                    label: "Main Model",
                    value: modelId,
                    items: modelIds,
                    onChange: (value: string) => setModelId(value as ModelId),
                  },
                  {
                    id: "mattingModel",
                    label: "Matting Model",
                    value: mattingModelId,
                    items: mattingModelIds,
                    onChange: (value: string) =>
                      setMattingModelId(value as MattingModelId),
                  },
                  {
                    id: "depthModel",
                    label: "Depth Model",
                    value: depthModelId,
                    items: depthModelIds,
                    onChange: (value: string) =>
                      setDepthModelId(value as DepthModelId),
                  },
                ].map(({ id, label, value, items, onChange }) => (
                  <div key={id} className="flex-3 w-full space-y-2">
                    <Label htmlFor={id}>{label}</Label>
                    <Select
                      value={value}
                      onValueChange={(v) => {
                        onChange(v);
                        setErrorMsg(null);
                      }}
                    >
                      <SelectTrigger id={id} className="w-full">
                        <SelectValue placeholder={`Select ${label}`} />
                      </SelectTrigger>
                      <SelectContent>
                        {items.map((item) => (
                          <SelectItem key={item} value={item}>
                            {formatModelLabel(item)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ))}

                <div className="flex-2 w-full space-y-2">
                  <Label htmlFor="device">Device</Label>
                  <Select
                    value={device}
                    onValueChange={(value) => {
                      setDevice(value as DeviceType);
                      setErrorMsg(null);
                    }}
                  >
                    <SelectTrigger id="device" className="w-full">
                      <SelectValue placeholder="Select device" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableDevices.map((availableDevice) => (
                        <SelectItem
                          key={availableDevice}
                          value={availableDevice}
                        >
                          {availableDevice.toUpperCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </fieldset>

            <fieldset disabled={uploadDisabled}>
              <div className="grid grid-cols-2 gap-6 pt-2 sm:grid-cols-3 lg:grid-cols-4">
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Label className="text-sm">Matting Settings</Label>
                  </div>
                  <div className="flex gap-4">
                    <div className="w-20 space-y-2">
                      <Label htmlFor="erosion" className="text-xs">
                        Erosion
                      </Label>
                      <NumberInput
                        id="erosion"
                        min={0}
                        max={100}
                        stepper={1}
                        value={options.erosion}
                        onValueChange={(v) =>
                          setOptions((prev) => ({ ...prev, erosion: v ?? 0 }))
                        }
                      />
                    </div>
                    <div className="w-20 space-y-2">
                      <Label htmlFor="dilation" className="text-xs">
                        Dilation
                      </Label>
                      <NumberInput
                        id="dilation"
                        min={0}
                        max={100}
                        stepper={1}
                        value={options.dilation}
                        onValueChange={(v) =>
                          setOptions((prev) => ({ ...prev, dilation: v ?? 0 }))
                        }
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="text-sm">Depth Settings</Label>
                  <div className="flex gap-4">
                    <div className="w-20 space-y-2">
                      <Label htmlFor="depthStrength" className="text-xs">
                        Strength
                      </Label>
                      <NumberInput
                        id="depthStrength"
                        min={0}
                        max={100}
                        stepper={1}
                        value={options.alphaStrength}
                        onValueChange={(v) =>
                          setOptions((prev) => ({
                            ...prev,
                            alphaStrength: v ?? 0,
                          }))
                        }
                      />
                    </div>
                    <div className="flex items-center gap-3 pt-6">
                      <Switch
                        id="invertGrayscale"
                        checked={options.invertGrayscale}
                        onCheckedChange={handleInvertChange}
                        className="cursor-pointer"
                      />
                      <Label
                        htmlFor="invertGrayscale"
                        className="text-xs cursor-pointer text-muted-foreground"
                      >
                        Invert Grayscale
                      </Label>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="text-sm">Video Settings</Label>
                  <div className="flex gap-4">
                    <div className="w-25 space-y-2">
                      <Label htmlFor="outputFormat" className="text-xs">
                        Output Format
                      </Label>
                      <Select
                        value={options.videoFormat}
                        onValueChange={handleVideoFormatChange}
                      >
                        <SelectTrigger id="outputFormat" className="w-full">
                          <SelectValue placeholder="Select an output format" />
                        </SelectTrigger>
                        <SelectContent>
                          {["gif", "webm"].map((format) => (
                            <SelectItem key={format} value={format}>
                              {format.toUpperCase()}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="w-25 space-y-2">
                      <Label htmlFor="alphaThreshold" className="text-xs">
                        Alpha Threshold
                      </Label>
                      <NumberInput
                        id="alphaThreshold"
                        min={0}
                        max={255}
                        stepper={1}
                        value={options.alphaThreshold}
                        onValueChange={(v) =>
                          setOptions((prev) => ({
                            ...prev,
                            alphaThreshold: v ?? 0,
                          }))
                        }
                        disabled={disableAlphaThreshold}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </fieldset>

            <UploadDropzone
              disabled={uploadDisabled}
              onFilesAdded={addFiles}
              helperText="Supports images (JPG, PNG, GIF, WebP) and videos"
            />

            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                onClick={() => handleRunAll()}
                disabled={runDisabled || isCancelling}
                className="gap-2"
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processing...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" />
                    {`Process All (${pendingFiles.length})`}
                  </>
                )}
              </Button>

              {!isProcessing && hasCompletedFiles && (
                <Button
                  type="button"
                  onClick={handleReRun}
                  variant="secondary"
                  className="gap-2"
                >
                  <RotateCw className="h-4 w-4" />
                  Re-Run
                </Button>
              )}

              {isProcessing && !isCancelling && (
                <Button
                  type="button"
                  variant="destructive"
                  onClick={handleCancel}
                  className="gap-2"
                >
                  <XIcon className="h-4 w-4" />
                  Cancel
                </Button>
              )}

              {hasCompletedFiles && (
                <Button
                  type="button"
                  onClick={handleDownloadZip}
                  variant="secondary"
                  className="gap-2"
                >
                  <Download className="h-4 w-4" />
                  {`Download ZIP (${completedCount})`}
                </Button>
              )}

              {mediaFiles.length > 0 && (
                <Button
                  type="button"
                  onClick={handleClearAll}
                  disabled={isProcessing}
                  variant="outline"
                  className="gap-2"
                >
                  <Trash2 className="h-4 w-4" />
                  Clear All
                </Button>
              )}

              {mediaFiles.length === 0 && (
                <Button
                  type="button"
                  onClick={handleLoadExample}
                  disabled={uploadDisabled}
                  variant="outline"
                  className="gap-2"
                >
                  <ImagePlus className="h-4 w-4" />
                  Load Example
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {mediaFiles.length > 0 && (
          <section className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            <Suspense
              fallback={
                <p className="text-sm text-muted-foreground">
                  Loading previews...
                </p>
              }
            >
              {mediaFiles.map((file) => (
                <MediaFileCard
                  key={file.id}
                  info={file}
                  onRemove={handleRemoveFile}
                  onPreview={setPreviewFile}
                  disableActions={isProcessing}
                />
              ))}
            </Suspense>
          </section>
        )}

        {previewFile && previewFile.result && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm">
            <div
              className="fixed inset-0 cursor-pointer"
              onClick={() => setPreviewFile(null)}
            >
              <Button
                size="icon"
                variant="ghost"
                className="absolute right-4 top-4 h-10 w-10 text-white/80 hover:bg-white/10 hover:text-white"
                aria-label="Close"
              >
                <XIcon className="h-6 w-6" />
              </Button>
            </div>

            <Suspense fallback={null}>
              <MediaComparisonSlider
                key={previewFile.id}
                firstMedia={previewFile.previewUrl}
                secondMedia={previewFile.result.transparentDataUrl}
                firstType={previewFile.type}
                secondType={previewFile.result.type}
                className="overflow-hidden rounded-xl shadow-2xl"
              />
            </Suspense>
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
