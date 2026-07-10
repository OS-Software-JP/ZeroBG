import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  CanvasSink,
  Input,
  UrlSource,
  type WrappedAudioBuffer,
  type WrappedCanvas,
} from "mediabunny";
import type { CanvasFrameSink, SrcFormatHint, SrcType } from "./types";
import { createGifPlaybackContext, maybeLoadGifBuffer } from "./gifSupport";
import { maybeLoadStillImage, type StillImageResult } from "./imageSupport";
import ControlsOverlay from "./ControlsOverlay";
import { formatTimestamp, resolveVolumeIcon } from "./utils";

export type MediaBunnyPlayerProps = {
  src: SrcType;
  srcFormat?: SrcFormatHint;
  autoPlay?: boolean;
  muted?: boolean;
  volume?: number; // 0..1 initial volume (ignored if muted=true)
  loop?: boolean;
  controls?: boolean; // show built-in overlay controls (default true)
  externalClock?: boolean; // render frames from renderAt() instead of an internal clock
  className?: string;
  style?: React.CSSProperties;
  onPlay?: () => void;
  onPause?: () => void;
  onEnded?: () => void;
  onError?: (error: unknown) => void;
  onReady?: () => void;
};

export type MediaBunnyPlayerHandle = {
  play: () => Promise<void>;
  pause: () => void;
  seekTo: (seconds: number) => Promise<void>;
  getCurrentTime: () => number;
  getDuration: () => number;
  isReady: () => boolean;
  renderAt: (seconds: number) => void;
};

const MediaBunnyPlayer = React.forwardRef<
  MediaBunnyPlayerHandle,
  MediaBunnyPlayerProps
>(
  (
    {
      src,
      srcFormat,
      autoPlay = false,
      muted = true,
      volume: initialVolume = 0.3,
      loop = false,
      controls = true,
      externalClock = false,
      className,
      style,
      onPlay,
      onPause,
      onEnded,
      onError,
      onReady,
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const [ready, setReady] = useState(false);
    const [hasVideo, setHasVideo] = useState(false);
    const [hasAudio, setHasAudio] = useState(false);
    const [playing, setPlaying] = useState(false);
    const [duration, setDuration] = useState(0);
    const [errorMsg, setErrorMsg] = useState<string>("");
    const [warningMsg, setWarningMsg] = useState<string>("");
    const [currentTime, setCurrentTime] = useState(0);
    const [controlsVisible, setControlsVisible] = useState(true);
    const [isFullscreen, setIsFullscreen] = useState(false);
    const readyRef = useRef(false);
    const readyNotifiedRef = useRef(false);

    // Volume state
    const [mutedState, setMutedState] = useState<boolean>(!!muted);
    const [volume, setVolume] = useState<number>(
      Math.max(0, Math.min(initialVolume, 1))
    );

    // Refs for media processing
    const audioContextRef = useRef<AudioContext | null>(null);
    const gainNodeRef = useRef<GainNode | null>(null);

    const videoSinkRef = useRef<CanvasFrameSink | null>(null);
    const audioSinkRef = useRef<AudioBufferSink | null>(null);
    const videoFrameIteratorRef = useRef<AsyncGenerator<
      WrappedCanvas,
      void,
      unknown
    > | null>(null);
    const audioBufferIteratorRef = useRef<AsyncGenerator<
      WrappedAudioBuffer,
      void,
      unknown
    > | null>(null);

    const nextFrameRef = useRef<WrappedCanvas | null>(null);
    const queuedAudioNodesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
    const isFullscreenRef = useRef(false);
    const sourceDimensionsRef = useRef<{
      width: number;
      height: number;
    } | null>(null);
    const lastRenderSourceRef = useRef<{
      source: CanvasImageSource;
      width: number;
      height: number;
    } | null>(null);

    // Playback timeline refs
    const totalDurationRef = useRef(0);
    const audioContextStartTimeRef = useRef<number | null>(null);
    const playbackTimeAtStartRef = useRef(0);
    const playingRef = useRef(false);

    // Misc refs
    const asyncIdRef = useRef(0);
    const rafIdRef = useRef<number | null>(null);
    const intervalIdRef = useRef<number | null>(null);
    const externalRenderPendingRef = useRef(false);
    const requestedExternalTimeRef = useRef<number | null>(null);
    const lastExternalTimeRef = useRef<number | null>(null);
    const renderAtTimeRef = useRef<(seconds: number) => void>(() => {});

    const draggingProgressRef = useRef(false);
    const draggingVolumeRef = useRef(false);
    const hideControlsTimeoutRef = useRef<number | null>(null);
    const setReadyState = (value: boolean) => {
      readyRef.current = value;
      setReady(value);
    };

    useEffect(() => {
      if (ready && !readyNotifiedRef.current) {
        readyNotifiedRef.current = true;
        onReady?.();
      } else if (!ready) {
        readyNotifiedRef.current = false;
      }
    }, [ready, onReady]);

    const isTouchDevice = useMemo(() => "ontouchstart" in window, []);

    const getPlaybackTime = () => {
      if (playingRef.current) {
        return (
          (audioContextRef.current?.currentTime ?? 0) -
          (audioContextStartTimeRef.current ?? 0) +
          playbackTimeAtStartRef.current
        );
      } else {
        return playbackTimeAtStartRef.current;
      }
    };

    const updateGain = () => {
      const actualVol = mutedState ? 0 : volume;
      if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = actualVol ** 2; // more precise control at low volumes
      }
    };

    const pickMinPositive = (...values: Array<number | undefined | null>) => {
      const filtered = values.filter(
        (value): value is number =>
          typeof value === "number" && Number.isFinite(value) && value > 0
      );
      if (!filtered.length) {
        return null;
      }
      return Math.min(...filtered);
    };

    const computeCanvasDimensions = useCallback(
      (
        sourceWidth: number,
        sourceHeight: number,
        fullscreen: boolean = isFullscreenRef.current
      ) => {
        const maxWidth =
          pickMinPositive(
            typeof window !== "undefined" ? window.innerWidth : undefined,
            typeof document !== "undefined"
              ? document.documentElement?.clientWidth
              : undefined,
            typeof window !== "undefined" ? window.screen?.width : undefined
          ) ?? sourceWidth;

        const maxHeight =
          pickMinPositive(
            typeof window !== "undefined" ? window.innerHeight : undefined,
            typeof document !== "undefined"
              ? document.documentElement?.clientHeight
              : undefined,
            typeof window !== "undefined" ? window.screen?.height : undefined
          ) ?? sourceHeight;

        if (fullscreen) {
          return {
            width: Math.max(1, Math.round(maxWidth)),
            height: Math.max(1, Math.round(maxHeight)),
          };
        }

        const scale = Math.min(
          1,
          maxWidth / sourceWidth,
          maxHeight / sourceHeight
        );

        return {
          width: Math.max(1, Math.round(sourceWidth * scale)),
          height: Math.max(1, Math.round(sourceHeight * scale)),
        };
      },
      []
    );

    const applyCanvasDimensions = useCallback(
      (
        sourceWidth: number,
        sourceHeight: number,
        fullscreen: boolean = isFullscreenRef.current
      ) => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        sourceDimensionsRef.current = {
          width: sourceWidth,
          height: sourceHeight,
        };

        const { width, height } = computeCanvasDimensions(
          sourceWidth,
          sourceHeight,
          fullscreen
        );

        if (canvas.width !== width) {
          canvas.width = width;
        }
        if (canvas.height !== height) {
          canvas.height = height;
        }

        return { width, height };
      },
      [computeCanvasDimensions]
    );

    const drawLetterboxed = (
      ctx: CanvasRenderingContext2D,
      source: CanvasImageSource,
      sourceWidth: number,
      sourceHeight: number
    ) => {
      const { width: canvasWidth, height: canvasHeight } = ctx.canvas;
      ctx.clearRect(0, 0, canvasWidth, canvasHeight);

      if (!sourceWidth || !sourceHeight) {
        return;
      }

      const scale = Math.min(
        canvasWidth / sourceWidth,
        canvasHeight / sourceHeight
      );
      const drawWidth = sourceWidth * scale;
      const drawHeight = sourceHeight * scale;
      const offsetX = (canvasWidth - drawWidth) / 2;
      const offsetY = (canvasHeight - drawHeight) / 2;

      ctx.fillStyle = "#000";
      if (offsetX > 0) {
        ctx.fillRect(0, 0, offsetX, canvasHeight);
        ctx.fillRect(canvasWidth - offsetX, 0, offsetX, canvasHeight);
      }
      if (offsetY > 0) {
        ctx.fillRect(0, 0, canvasWidth, offsetY);
        ctx.fillRect(0, canvasHeight - offsetY, canvasWidth, offsetY);
      }

      ctx.drawImage(source, offsetX, offsetY, drawWidth, drawHeight);
    };

    const redrawLastFrame = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const last = lastRenderSourceRef.current;
      if (!last) {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        return;
      }

      drawLetterboxed(ctx, last.source, last.width, last.height);
    }, []);

    const recomputeCanvasSize = useCallback(
      (fullscreen: boolean = isFullscreenRef.current) => {
        const dims = sourceDimensionsRef.current;
        if (!dims) return;
        applyCanvasDimensions(dims.width, dims.height, fullscreen);
        redrawLastFrame();
      },
      [applyCanvasDimensions, redrawLastFrame]
    );

    const disposeIterators = () => {
      void videoFrameIteratorRef.current?.return();
      void audioBufferIteratorRef.current?.return();
      videoFrameIteratorRef.current = null;
      audioBufferIteratorRef.current = null;
    };

    const stopQueuedAudioNodes = () => {
      for (const node of queuedAudioNodesRef.current) {
        try {
          node.stop();
        } catch {
          // ignore
        }
      }
      queuedAudioNodesRef.current.clear();
    };

    const clearTimers = () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (intervalIdRef.current !== null) {
        clearInterval(intervalIdRef.current);
        intervalIdRef.current = null;
      }
      if (hideControlsTimeoutRef.current !== null) {
        clearTimeout(hideControlsTimeoutRef.current);
        hideControlsTimeoutRef.current = null;
      }
    };

    const drawCanvas = (frame: WrappedCanvas) => {
      const ctx = canvasRef.current?.getContext("2d");
      if (!ctx) return;

      drawLetterboxed(
        ctx,
        frame.canvas,
        frame.canvas.width,
        frame.canvas.height
      );
      lastRenderSourceRef.current = {
        source: frame.canvas,
        width: frame.canvas.width,
        height: frame.canvas.height,
      };
    };

    const updateNextFrame = async () => {
      const currentAsyncId = asyncIdRef.current;

      while (true) {
        const next =
          (await videoFrameIteratorRef.current!.next()).value ?? null;
        if (!next) break;

        if (currentAsyncId !== asyncIdRef.current) break;

        const t = getPlaybackTime();
        if (next.timestamp <= t) {
          drawCanvas(next);
        } else {
          nextFrameRef.current = next;
          break;
        }
      }
    };

    const startVideoIterator = async () => {
      if (!videoSinkRef.current) return;
      asyncIdRef.current++;

      await videoFrameIteratorRef.current?.return();
      videoFrameIteratorRef.current = videoSinkRef.current.canvases(
        getPlaybackTime()
      );

      const first = (await videoFrameIteratorRef.current.next()).value ?? null;
      if (first) {
        drawCanvas(first);
      }
      nextFrameRef.current =
        (await videoFrameIteratorRef.current.next()).value ?? null;
    };

    const renderAtTime = (seconds: number) => {
      if (!externalClock || !readyRef.current) return;

      const total = totalDurationRef.current;
      requestedExternalTimeRef.current = Math.max(
        0,
        Math.min(seconds, total || seconds)
      );
      if (externalRenderPendingRef.current) return;

      externalRenderPendingRef.current = true;
      void (async () => {
        try {
          while (requestedExternalTimeRef.current !== null) {
            const requestedTime = requestedExternalTimeRef.current;
            requestedExternalTimeRef.current = null;

            const previousTime = lastExternalTimeRef.current;
            playbackTimeAtStartRef.current = requestedTime;
            audioContextStartTimeRef.current = null;

            if (
              videoSinkRef.current &&
              ((previousTime === null && requestedTime > 0) ||
                (previousTime !== null && requestedTime < previousTime))
            ) {
              await startVideoIterator();
            } else {
              const nextFrame = nextFrameRef.current;
              if (nextFrame && nextFrame.timestamp <= requestedTime) {
                drawCanvas(nextFrame);
                nextFrameRef.current = null;
                await updateNextFrame();
              }
            }

            lastExternalTimeRef.current = requestedTime;
            if (controls !== false && !draggingProgressRef.current) {
              setCurrentTime(Math.min(requestedTime, total));
            }
          }
        } catch (error) {
          console.error("Failed to render synchronized media frame:", error);
          onError?.(error);
        } finally {
          externalRenderPendingRef.current = false;
          if (requestedExternalTimeRef.current !== null) {
            renderAtTimeRef.current(requestedExternalTimeRef.current);
          }
        }
      })();
    };
    renderAtTimeRef.current = renderAtTime;

    const initFromGifBuffer = async (buffer: ArrayBuffer) => {
      const { sink, width, height, totalDuration } =
        await createGifPlaybackContext(buffer);

      totalDurationRef.current = totalDuration;
      playbackTimeAtStartRef.current = 0;
      setDuration(totalDuration);

      const canvasEl = canvasRef.current!;
      canvasEl.style.display = "";
      applyCanvasDimensions(width, height);

      if (containerRef.current) {
        containerRef.current.style.background = "transparent";
      }

      videoSinkRef.current = sink;
      audioSinkRef.current = null;
      nextFrameRef.current = null;

      setHasVideo(true);
      setHasAudio(false);

      const AudioContextCtor: typeof AudioContext =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioContextCtor();
      audioContextRef.current = ctx;
      gainNodeRef.current = ctx.createGain();
      gainNodeRef.current.connect(ctx.destination);
      updateGain();

      await startVideoIterator();
      setReadyState(true);

      if (autoPlay && !externalClock) {
        try {
          await play();
        } catch {
          // Autoplay might be blocked by the browser.
        }
      }

      clearTimers();
      if (!externalClock) {
        rafIdRef.current = requestAnimationFrame(() => renderLoop());
        intervalIdRef.current = window.setInterval(
          () => renderLoop(false),
          500
        );
      }
      showControlsTemporarily();
    };

    const initFromStillImage = async (imageData: StillImageResult) => {
      try {
        const canvasEl = canvasRef.current;
        if (!canvasEl) return;

        canvasEl.style.display = "";
        applyCanvasDimensions(imageData.width, imageData.height);

        const ctx = canvasEl.getContext("2d");
        if (!ctx) {
          throw new Error("Failed to acquire 2D context for still image.");
        }

        const cacheCanvas = document.createElement("canvas");
        cacheCanvas.width = imageData.width;
        cacheCanvas.height = imageData.height;
        const cacheCtx = cacheCanvas.getContext("2d");
        if (!cacheCtx) {
          throw new Error("Failed to allocate backing canvas for still image.");
        }
        cacheCtx.drawImage(
          imageData.source,
          0,
          0,
          imageData.width,
          imageData.height
        );

        drawLetterboxed(
          ctx,
          cacheCanvas,
          cacheCanvas.width,
          cacheCanvas.height
        );

        lastRenderSourceRef.current = {
          source: cacheCanvas,
          width: cacheCanvas.width,
          height: cacheCanvas.height,
        };

        if (containerRef.current) {
          containerRef.current.style.background = "transparent";
        }

        totalDurationRef.current = 0;
        playbackTimeAtStartRef.current = 0;
        setDuration(0);

        videoSinkRef.current = null;
        audioSinkRef.current = null;
        nextFrameRef.current = null;

        setHasVideo(true);
        setHasAudio(false);
        setReadyState(true);
        setControlsVisible(false);
      } finally {
        imageData.cleanup();
      }
    };

    const runAudioIterator = async () => {
      if (!audioSinkRef.current || !audioContextRef.current) return;
      for await (const {
        buffer,
        timestamp,
      } of audioBufferIteratorRef.current!) {
        const ctx = audioContextRef.current;
        if (!ctx) break;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(gainNodeRef.current!);

        const startTs =
          (audioContextStartTimeRef.current ?? 0) +
          timestamp -
          playbackTimeAtStartRef.current;

        if (startTs >= ctx.currentTime) {
          node.start(startTs);
        } else {
          node.start(ctx.currentTime, ctx.currentTime - startTs);
        }

        queuedAudioNodesRef.current.add(node);
        node.onended = () => {
          queuedAudioNodesRef.current.delete(node);
        };

        if (timestamp - getPlaybackTime() >= 1) {
          await new Promise<void>((resolve) => {
            const id = setInterval(() => {
              if (timestamp - getPlaybackTime() < 1) {
                clearInterval(id);
                resolve();
              }
            }, 100);
          });
        }
      }
    };

    const renderLoop = (requestFrame = true) => {
      if (readyRef.current) {
        const t = getPlaybackTime();

        // End handling
        if (t >= totalDurationRef.current && totalDurationRef.current > 0) {
          if (loop) {
            // loop back to start
            void seekToTime(0).then(() => {
              if (playingRef.current) {
                void play();
              }
            });
          } else {
            pauseInternal();
            playbackTimeAtStartRef.current = totalDurationRef.current;
            setCurrentTime(totalDurationRef.current);
            onEnded?.();
          }
        } else {
          // draw next frame if due
          const nextFrame = nextFrameRef.current;
          if (nextFrame && nextFrame.timestamp <= t) {
            drawCanvas(nextFrame);
            nextFrameRef.current = null;
            void updateNextFrame();
          }
          if (!draggingProgressRef.current) {
            setCurrentTime(Math.min(t, totalDurationRef.current));
          }
        }
      }

      if (requestFrame) {
        rafIdRef.current = requestAnimationFrame(() => renderLoop());
      }
    };

    const play = async () => {
      if (!readyRef.current) return;

      const ctx = audioContextRef.current;
      if (!ctx) {
        return;
      }
      if (ctx.state === "suspended") {
        try {
          await ctx.resume();
        } catch {
          // Autoplay might be blocked
        }
      }

      if (
        getPlaybackTime() >= totalDurationRef.current &&
        totalDurationRef.current > 0
      ) {
        playbackTimeAtStartRef.current = 0;
        await startVideoIterator();
      }

      audioContextStartTimeRef.current = ctx.currentTime;
      playingRef.current = true;
      setPlaying(true);
      onPlay?.();

      if (audioSinkRef.current) {
        void audioBufferIteratorRef.current?.return();
        audioBufferIteratorRef.current = audioSinkRef.current.buffers(
          getPlaybackTime()
        );
        void runAudioIterator();
      }
    };

    const pauseInternal = () => {
      playbackTimeAtStartRef.current = getPlaybackTime();
      playingRef.current = false;
      setPlaying(false);
      void audioBufferIteratorRef.current?.return();
      audioBufferIteratorRef.current = null;
      stopQueuedAudioNodes();
      onPause?.();
    };

    const pause = () => {
      pauseInternal();
    };

    const togglePlay = () => {
      if (!readyRef.current) return;
      if (playingRef.current) {
        pause();
      } else {
        void play();
      }
    };

    const seekToTime = async (seconds: number) => {
      seconds = Math.max(
        0,
        Math.min(seconds, totalDurationRef.current || seconds)
      );
      setCurrentTime(seconds);

      const wasPlaying = playingRef.current;
      if (wasPlaying) {
        pauseInternal();
      }

      playbackTimeAtStartRef.current = seconds;
      await startVideoIterator();

      if (
        wasPlaying &&
        playbackTimeAtStartRef.current < totalDurationRef.current
      ) {
        void play();
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        play: () => play(),
        pause: () => pause(),
        seekTo: (seconds: number) => seekToTime(seconds),
        getCurrentTime: () => getPlaybackTime(),
        getDuration: () =>
          totalDurationRef.current > 0
            ? totalDurationRef.current
            : duration || totalDurationRef.current,
        isReady: () => readyRef.current,
        renderAt: (seconds: number) => renderAtTimeRef.current(seconds),
      }),
      [duration, getPlaybackTime, pause, play, seekToTime]
    );

    const showControlsTemporarily = () => {
      if (controls === false) return;
      if (!hasVideo) return; // always show controls (non-auto-hide) for audio-only
      setControlsVisible(true);
      if (hideControlsTimeoutRef.current) {
        clearTimeout(hideControlsTimeoutRef.current);
      }
      hideControlsTimeoutRef.current = window.setTimeout(() => {
        if (draggingProgressRef.current) return;
        setControlsVisible(false);
      }, 2000);
    };

    const hideControls = () => {
      if (!hasVideo) return;
      setControlsVisible(false);
    };

    const initFromSrc = async (
      resource: SrcType,
      formatHint?: SrcFormatHint
    ) => {
      try {
        // Stop and cleanup previous
        pauseInternal();
        disposeIterators();
        clearTimers();
        asyncIdRef.current++;
        setReadyState(false);
        setErrorMsg("");
        setWarningMsg("");
        setHasAudio(false);
        setHasVideo(false);
        setCurrentTime(0);
        totalDurationRef.current = 0;
        nextFrameRef.current = null;
        requestedExternalTimeRef.current = null;
        lastExternalTimeRef.current = null;
        videoSinkRef.current = null;
        audioSinkRef.current = null;

        if (audioContextRef.current) {
          try {
            audioContextRef.current.close();
          } catch {
            // ignore
          }
        }
        audioContextRef.current = null;
        gainNodeRef.current = null;

        const canvas = canvasRef.current!;
        const ctx2d = canvas.getContext("2d");
        if (ctx2d) {
          ctx2d.fillStyle = "#000";
          ctx2d.fillRect(0, 0, canvas.width, canvas.height);
        }
        lastRenderSourceRef.current = null;
        sourceDimensionsRef.current = null;

        const gifBuffer = await maybeLoadGifBuffer(resource, formatHint);
        if (gifBuffer) {
          await initFromGifBuffer(gifBuffer);
          return;
        }

        const stillImage = await maybeLoadStillImage(resource, formatHint);
        if (stillImage) {
          await initFromStillImage(stillImage);
          return;
        }

        // Build Input
        const source =
          typeof resource === "string"
            ? new UrlSource(resource)
            : new BlobSource(resource);
        const input = new Input({ source, formats: ALL_FORMATS });

        playbackTimeAtStartRef.current = 0;
        const total = await input.computeDuration();
        totalDurationRef.current = total;
        setDuration(total);

        let videoTrack = await input.getPrimaryVideoTrack();
        let audioTrack = await input.getPrimaryAudioTrack();

        let problemMessage = "";

        if (videoTrack) {
          if (videoTrack.codec === null) {
            problemMessage += "Unsupported video codec. ";
            videoTrack = null;
          } else if (!(await videoTrack.canDecode())) {
            problemMessage += "Unable to decode the video track. ";
            videoTrack = null;
          }
        }

        if (audioTrack) {
          if (audioTrack.codec === null) {
            problemMessage += "Unsupported audio codec. ";
            audioTrack = null;
          } else if (!(await audioTrack.canDecode())) {
            problemMessage += "Unable to decode the audio track. ";
            audioTrack = null;
          }
        }

        if (!videoTrack && !audioTrack) {
          if (!problemMessage) {
            problemMessage = "No audio or video track found.";
          }
          throw new Error(problemMessage);
        }

        if (problemMessage) {
          setWarningMsg(problemMessage);
        }

        // AudioContext creation
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const AudioContextCtor: typeof AudioContext =
          (window as any).AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioContextCtor({
          sampleRate: audioTrack?.sampleRate,
        });
        audioContextRef.current = ctx;
        gainNodeRef.current = ctx.createGain();
        gainNodeRef.current.connect(ctx.destination);
        updateGain();

        // Video transparency/background
        let videoCanBeTransparent = false;
        if (videoTrack) {
          try {
            videoCanBeTransparent = await videoTrack.canBeTransparent();
          } catch {
            // ignore
          }
        }
        if (containerRef.current) {
          containerRef.current.style.background = videoCanBeTransparent
            ? "transparent"
            : "";
        }

        // Sinks
        videoSinkRef.current = videoTrack
          ? new CanvasSink(videoTrack, {
              poolSize: 2,
              fit: "contain",
              alpha: videoCanBeTransparent,
            })
          : null;

        audioSinkRef.current = audioTrack
          ? new AudioBufferSink(audioTrack)
          : null;

        // Canvas sizing for video
        if (videoTrack) {
          setHasVideo(true);
          const canvasEl = canvasRef.current!;
          canvasEl.style.display = "";
          applyCanvasDimensions(
            videoTrack.displayWidth,
            videoTrack.displayHeight
          );
        } else {
          setHasVideo(false);
          const canvasEl = canvasRef.current!;
          canvasEl.style.display = "none";
        }

        // Audio presence affects controls visibility
        setHasAudio(!!audioTrack);

        await startVideoIterator();
        setReadyState(true);

        // Autoplay if requested and allowed
        if (autoPlay && !externalClock) {
          try {
            await play();
          } catch {
            // Autoplay might be blocked. Leave paused.
          }
        }

        // Start render loops
        clearTimers();
        if (!externalClock) {
          rafIdRef.current = requestAnimationFrame(() => renderLoop());
          intervalIdRef.current = window.setInterval(
            () => renderLoop(false),
            500
          );
        }

        if (!videoSinkRef.current) {
          // audio-only: keep controls visible
          setControlsVisible(true);
        } else {
          // show controls then auto-hide
          showControlsTemporarily();
        }
      } catch (err) {
        console.error(err);
        setErrorMsg(String(err));
        onError?.(err);
        setReadyState(false);
        setHasAudio(false);
        setHasVideo(false);
        // Stop loops
        clearTimers();
      }
    };

    // Init on src change
    useEffect(() => {
      void initFromSrc(src, srcFormat);
      return () => {
        // cleanup on src change / unmount
        pauseInternal();
        disposeIterators();
        stopQueuedAudioNodes();
        clearTimers();
        asyncIdRef.current++;
        if (audioContextRef.current) {
          try {
            audioContextRef.current.close();
          } catch {
            // ignore
          }
          audioContextRef.current = null;
          gainNodeRef.current = null;
        }
        videoSinkRef.current = null;
        audioSinkRef.current = null;
        nextFrameRef.current = null;
        sourceDimensionsRef.current = null;
        lastRenderSourceRef.current = null;

        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (ctx && canvas) {
          ctx.fillStyle = "#000";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [src, srcFormat, autoPlay, loop, externalClock]);

    // Update gain when volume/muted changes
    useEffect(() => {
      updateGain();
    }, [volume, mutedState]);

    // Keep playingRef in sync with state
    useEffect(() => {
      playingRef.current = playing;
    }, [playing]);

    // Resize: update time string formatting
    useEffect(() => {
      const onResize = () => {
        if (totalDurationRef.current) {
          setCurrentTime(getPlaybackTime());
          setDuration(totalDurationRef.current);
        }
        recomputeCanvasSize();
      };
      window.addEventListener("resize", onResize);
      return () => window.removeEventListener("resize", onResize);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [recomputeCanvasSize]);

    // Fullscreen change detect
    useEffect(() => {
      const handler = () => {
        const fullscreen = !!document.fullscreenElement;
        setIsFullscreen(fullscreen);
        recomputeCanvasSize(fullscreen);
      };
      document.addEventListener("fullscreenchange", handler);
      return () => {
        document.removeEventListener("fullscreenchange", handler);
      };
    }, [recomputeCanvasSize]);

    useEffect(() => {
      isFullscreenRef.current = isFullscreen;
    }, [isFullscreen]);

    // Keyboard controls when container focused
    const onKeyDown = (e: React.KeyboardEvent) => {
      if (!readyRef.current) return;
      const code = e.code;
      if (code === "Space" || code === "KeyK") {
        togglePlay();
      } else if (code === "KeyF") {
        toggleFullscreen();
      } else if (code === "ArrowLeft") {
        void seekToTime(Math.max(getPlaybackTime() - 5, 0));
      } else if (code === "ArrowRight") {
        void seekToTime(
          Math.min(getPlaybackTime() + 5, totalDurationRef.current)
        );
      } else if (code === "KeyM") {
        setMutedState((m) => !m);
      } else {
        return;
      }
      showControlsTemporarily();
      e.preventDefault();
    };

    const toggleFullscreen = () => {
      const el = containerRef.current;
      if (!el) return;
      if (document.fullscreenElement) {
        void document.exitFullscreen();
      } else {
        el.requestFullscreen().catch((e) => {
          console.error("Failed to enter fullscreen mode:", e);
        });
      }
    };

    // Pointer handlers: progress
    const onProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!readyRef.current) return;
      draggingProgressRef.current = true;
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);

      const rect = target.getBoundingClientRect();
      const completion = Math.max(
        Math.min((e.clientX - rect.left) / rect.width, 1),
        0
      );
      const newTime = completion * (totalDurationRef.current || 0);
      setCurrentTime(newTime);

      if (hideControlsTimeoutRef.current)
        clearTimeout(hideControlsTimeoutRef.current);

      const onUp = (ev: PointerEvent) => {
        draggingProgressRef.current = false;
        try {
          target.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        const rect2 = target.getBoundingClientRect();
        const completion2 = Math.max(
          Math.min((ev.clientX - rect2.left) / rect2.width, 1),
          0
        );
        const newTime2 = completion2 * (totalDurationRef.current || 0);
        void seekToTime(newTime2);
        showControlsTemporarily();
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointerup", onUp, { once: true });
    };

    const onProgressPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingProgressRef.current || !readyRef.current) return;
      const target = e.currentTarget;
      const rect = target.getBoundingClientRect();
      const completion = Math.max(
        Math.min((e.clientX - rect.left) / rect.width, 1),
        0
      );
      const newTime = completion * (totalDurationRef.current || 0);
      setCurrentTime(newTime);
    };

    // Pointer handlers: volume
    const onVolumePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      draggingVolumeRef.current = true;
      const target = e.currentTarget;
      target.setPointerCapture(e.pointerId);

      const rect = target.getBoundingClientRect();
      const v = Math.max(Math.min((e.clientX - rect.left) / rect.width, 1), 0);
      setMutedState(false);
      setVolume(v);

      if (hideControlsTimeoutRef.current)
        clearTimeout(hideControlsTimeoutRef.current);

      const onUp = (ev: PointerEvent) => {
        draggingVolumeRef.current = false;
        try {
          target.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        const rect2 = target.getBoundingClientRect();
        const v2 = Math.max(
          Math.min((ev.clientX - rect2.left) / rect2.width, 1),
          0
        );
        setVolume(v2);
        showControlsTemporarily();
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointerup", onUp, { once: true });
    };

    const onVolumePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingVolumeRef.current) return;
      const target = e.currentTarget;
      const rect = target.getBoundingClientRect();
      const v = Math.max(Math.min((e.clientX - rect.left) / rect.width, 1), 0);
      setVolume(v);
    };

    const showMilliseconds =
      typeof window !== "undefined" && window.innerWidth >= 640;
    const curTimeStr = formatTimestamp(currentTime || 0, {
      includeMilliseconds: showMilliseconds,
    });
    const durationStr = duration
      ? formatTimestamp(duration, { includeMilliseconds: showMilliseconds })
      : "--:--";

    // Click handlers on container
    const onContainerClick = () => {
      if (!readyRef.current || !controls) return;
      if (isTouchDevice) {
        if (controlsVisible) {
          hideControls();
        } else {
          showControlsTemporarily();
        }
      } else {
        togglePlay();
      }
    };

    const onControlsClick = (e: React.MouseEvent) => {
      e.stopPropagation(); // don't toggle play
      showControlsTemporarily();
    };

    // Show controls on pointer move (desktop)
    const onContainerPointerMove = (e: React.PointerEvent) => {
      if (!readyRef.current || e.pointerType === "touch") return;
      showControlsTemporarily();
    };

    const onContainerPointerLeave = (e: React.PointerEvent) => {
      if (!hasVideo) return;
      if (
        draggingProgressRef.current ||
        draggingVolumeRef.current ||
        e.pointerType === "touch"
      )
        return;
      hideControls();
      if (hideControlsTimeoutRef.current) {
        clearTimeout(hideControlsTimeoutRef.current);
        hideControlsTimeoutRef.current = null;
      }
    };

    // Some minimal styles
    const baseBg = hasVideo ? "#000" : "transparent";
    const progressPercent = duration ? 100 * (currentTime / duration) : 0;
    const effectiveVolume = mutedState ? 0 : volume;
    const volumePercent = effectiveVolume * 100;

    const volumeIcon = resolveVolumeIcon(effectiveVolume);

    return (
      <div
        ref={containerRef}
        className={className}
        style={{
          position: "relative",
          background: baseBg,
          userSelect: "none",
          touchAction: "manipulation",
          ...style,
        }}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onClick={onContainerClick}
        onPointerMove={onContainerPointerMove}
        onPointerLeave={onContainerPointerLeave}
        aria-label="Media player"
        role="group"
      >
        <canvas
          ref={canvasRef}
          style={{
            background:
              "url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAABnRSTlMAAAAAAABupgeRAAAAJ0lEQVR42mNMS0tjwAaMjY2xijOOaqCJhpkzZ2KVOHv27KgG+mkAALrgL/mCZTAbAAAAAElFTkSuQmCC)",
            width: "100%",
            height: "100%",
            objectFit: "cover",
          }}
        />

        {controls !== false && (hasVideo || hasAudio) && (
          <ControlsOverlay
            hasVideo={hasVideo}
            hasAudio={hasAudio}
            visible={controlsVisible}
            playing={playing}
            currentTime={currentTime}
            duration={duration}
            currentTimeLabel={curTimeStr}
            durationLabel={durationStr}
            progressPercent={progressPercent}
            volumePercent={volumePercent}
            muted={mutedState}
            volumeIcon={volumeIcon}
            isFullscreen={isFullscreen}
            onTogglePlay={togglePlay}
            onToggleMute={() => setMutedState((m) => !m)}
            onToggleFullscreen={toggleFullscreen}
            onControlsClick={onControlsClick}
            onProgressPointerDown={onProgressPointerDown}
            onProgressPointerMove={onProgressPointerMove}
            onVolumePointerDown={onVolumePointerDown}
            onVolumePointerMove={onVolumePointerMove}
          />
        )}

        {warningMsg && (
          <div
            style={{
              position: "absolute",
              left: 8,
              top: 8,
              right: 8,
              color: "#ffeb3b",
              background: "rgba(0,0,0,0.6)",
              padding: "6px 8px",
              borderRadius: 6,
              fontSize: 12,
            }}
            role="status"
          >
            {warningMsg}
          </div>
        )}

        {errorMsg && (
          <div
            style={{
              position: "absolute",
              left: 8,
              top: 8,
              right: 8,
              color: "#ff5252",
              background: "rgba(0,0,0,0.7)",
              padding: "8px 10px",
              borderRadius: 6,
            }}
            role="alert"
          >
            {errorMsg}
          </div>
        )}
      </div>
    );
  }
);

MediaBunnyPlayer.displayName = "MediaBunnyPlayer";

export default MediaBunnyPlayer;
