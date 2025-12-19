import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
} from "react";
import MediaBunnyPlayer, {
  type MediaBunnyPlayerHandle,
} from "../MediaBunnyPlayer";

interface MediaComparisonSliderProps {
  firstMedia: string;
  secondMedia: string;
  firstType?: "image" | "gif" | "video";
  secondType?: "image" | "gif" | "video";
  className?: string;
  style?: CSSProperties;
  onSliderChange?: (position: number) => void;
}

type MediaType = "image" | "gif" | "video";

const containerBaseStyle: CSSProperties = {
  position: "absolute",
  userSelect: "none",
  maxHeight: "calc(100% - 100px)",
};

const fullSizeStyle: CSSProperties = {
  width: "100%",
  height: "100%",
};

const overlayBaseStyle: CSSProperties = {
  position: "absolute",
  top: 0,
  left: 0,
  width: "100%",
  height: "100%",
  overflow: "hidden",
};

const sliderHandleBaseStyle: CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  width: "56px",
  cursor: "col-resize",
  transform: "translateX(-50%)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
};

const sliderHandleLineStyle: CSSProperties = {
  position: "absolute",
  top: 0,
  bottom: 0,
  left: "50%",
  width: "3px",
  transform: "translateX(-50%)",
  background:
    "linear-gradient(180deg, rgba(255,255,255,0), rgba(255,255,255,1), rgba(255,255,255,0))",
  pointerEvents: "none",
};

const sliderHandleKnobStyle: CSSProperties = {
  position: "relative",
  width: "32px",
  height: "32px",
  borderRadius: "9999px",
  background: "linear-gradient(135deg, #ffffff 0%, #e2e8f0 100%)",
  border: "1px solid rgba(148, 163, 184, 0.35)",
  boxShadow:
    "0 15px 30px rgba(15, 23, 42, 0.25), 0 4px 10px rgba(15, 23, 42, 0.2)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  transition: "transform 160ms ease, box-shadow 220ms ease",
  pointerEvents: "none",
};

const sliderHandleKnobIconStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "#1f2937",
  pointerEvents: "none",
};

const mediaBaseStyle: CSSProperties = {
  width: "100%",
  height: "auto",
};

const MediaComparisonSlider: React.FC<MediaComparisonSliderProps> = ({
  firstMedia,
  secondMedia,
  firstType,
  secondType,
  className = "",
  style = {},
  onSliderChange,
}) => {
  const [sliderPosition, setSliderPosition] = useState<number>(50);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const firstPlayerRef = useRef<MediaBunnyPlayerHandle | null>(null);
  const secondPlayerRef = useRef<MediaBunnyPlayerHandle | null>(null);
  const [firstReady, setFirstReady] = useState(false);
  const [secondReady, setSecondReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [endedState, setEndedState] = useState<{
    first: boolean;
    second: boolean;
  }>({
    first: false,
    second: false,
  });

  const firstMediaType: MediaType = firstType || "image";
  const secondMediaType: MediaType = secondType || "image";

  const handleReady = useCallback((which: "first" | "second") => {
    if (which === "first") {
      setFirstReady(true);
    } else {
      setSecondReady(true);
    }
  }, []);

  const handleEnded = useCallback((which: "first" | "second") => {
    setEndedState((prev) => {
      if (prev[which]) {
        return prev;
      }
      return { ...prev, [which]: true };
    });
  }, []);

  const startSynchronizedPlayback = useCallback(async () => {
    const firstPlayer = firstPlayerRef.current;
    const secondPlayer = secondPlayerRef.current;

    if (!firstPlayer || !secondPlayer) return;

    setEndedState({ first: false, second: false });
    setIsPlaying(true);

    try {
      await Promise.all([firstPlayer.seekTo(0), secondPlayer.seekTo(0)]);
      await Promise.all([firstPlayer.play(), secondPlayer.play()]);
    } catch (error) {
      console.error("Failed to start synchronized playback:", error);
      setIsPlaying(false);
    }
  }, []);

  useEffect(() => {
    if (firstReady && secondReady && !isPlaying) {
      void startSynchronizedPlayback();
    }
  }, [firstReady, secondReady, isPlaying, startSynchronizedPlayback]);

  useEffect(() => {
    if (endedState.first && endedState.second) {
      setIsPlaying((playing) => (playing ? false : playing));
    }
  }, [endedState]);

  useEffect(() => {
    firstPlayerRef.current?.pause();
    secondPlayerRef.current?.pause();
    setFirstReady(false);
    setIsPlaying(false);
  }, [firstMedia, firstMediaType]);

  useEffect(() => {
    firstPlayerRef.current?.pause();
    secondPlayerRef.current?.pause();
    setSecondReady(false);
    setIsPlaying(false);
  }, [secondMedia, secondMediaType]);

  const handleMove = (clientX: number): void => {
    if (!containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const percentage = Math.max(0, Math.min(100, (x / rect.width) * 100));
    setSliderPosition(percentage);

    if (onSliderChange) {
      onSliderChange(percentage);
    }
  };

  const handleMouseDown = (): void => setIsDragging(true);

  const handleMouseUp = (): void => setIsDragging(false);

  const handleMouseMove = (e: MouseEvent): void => {
    if (isDragging) {
      handleMove(e.clientX);
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>): void => {
    if (e.touches.length > 0) {
      handleMove(e.touches[0].clientX);
    }
  };

  useEffect(() => {
    if (isDragging) {
      document.addEventListener("mousemove", handleMouseMove);
      document.addEventListener("mouseup", handleMouseUp);
      return () => {
        document.removeEventListener("mousemove", handleMouseMove);
        document.removeEventListener("mouseup", handleMouseUp);
      };
    }
  }, [isDragging]);

  const renderMedia = (
    src: string,
    type: MediaType,
    ref: React.RefObject<MediaBunnyPlayerHandle | null>,
    which: "first" | "second"
  ): JSX.Element => {
    return (
      <MediaBunnyPlayer
        ref={ref}
        src={src}
        srcFormat={type}
        autoPlay={false}
        controls={false}
        loop={false}
        style={mediaBaseStyle}
        onReady={() => handleReady(which)}
        onEnded={() => handleEnded(which)}
      />
    );
  };

  return (
    <div
      ref={containerRef}
      className={className}
      style={{
        ...containerBaseStyle,
        ...style,
        cursor: isDragging ? "col-resize" : "default",
      }}
      onMouseDown={handleMouseDown}
      onTouchStart={() => setIsDragging(true)}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => setIsDragging(false)}
    >
      {/* 右側のメディア（背景） */}
      <div style={fullSizeStyle}>
        {renderMedia(secondMedia, secondMediaType, secondPlayerRef, "second")}
      </div>

      {/* 左側のメディア（オーバーレイ） */}
      <div
        style={{
          ...overlayBaseStyle,
          clipPath: `inset(0 ${100 - sliderPosition}% 0 0)`,
        }}
      >
        {renderMedia(firstMedia, firstMediaType, firstPlayerRef, "first")}
      </div>

      {/* スライダーハンドル */}
      <div
        style={{
          ...sliderHandleBaseStyle,
          left: `${sliderPosition}%`,
        }}
      >
        <div style={sliderHandleLineStyle} />
        <div
          style={{
            ...sliderHandleKnobStyle,
            transform: isDragging ? "scale(1.08)" : "scale(1)",
            boxShadow: isDragging
              ? "0 20px 35px rgba(15, 23, 42, 0.35), 0 8px 16px rgba(15, 23, 42, 0.25)"
              : sliderHandleKnobStyle.boxShadow,
          }}
        >
          <div style={sliderHandleKnobIconStyle}>
            <svg
              width="16"
              height="16"
              viewBox="0 0 18 18"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M7 4L3 9L7 14"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M11 4L15 9L11 14"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};

export default MediaComparisonSlider;
