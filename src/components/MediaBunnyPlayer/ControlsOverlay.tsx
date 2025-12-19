import React from "react";

interface ControlsOverlayProps {
  hasVideo: boolean;
  hasAudio: boolean;
  visible: boolean;
  playing: boolean;
  currentTime: number;
  duration: number;
  currentTimeLabel: string;
  durationLabel: string;
  progressPercent: number;
  volumePercent: number;
  muted: boolean;
  volumeIcon: string;
  isFullscreen: boolean;
  onTogglePlay: () => void;
  onToggleMute: () => void;
  onToggleFullscreen: () => void;
  onControlsClick: (event: React.MouseEvent<HTMLDivElement>) => void;
  onProgressPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onProgressPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onVolumePointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
  onVolumePointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
}

export const ControlsOverlay: React.FC<ControlsOverlayProps> = ({
  hasVideo,
  hasAudio,
  visible,
  playing,
  currentTime,
  duration,
  currentTimeLabel,
  durationLabel,
  progressPercent,
  volumePercent,
  muted,
  volumeIcon,
  isFullscreen,
  onTogglePlay,
  onToggleMute,
  onToggleFullscreen,
  onControlsClick,
  onProgressPointerDown,
  onProgressPointerMove,
  onVolumePointerDown,
  onVolumePointerMove,
}) => {
  return (
    <div
      onClick={onControlsClick}
      style={{
        position: hasVideo ? "absolute" : "relative",
        left: 0,
        right: 0,
        bottom: 0,
        padding: "8px 12px",
        background: "linear-gradient(transparent, rgba(0,0,0,0.6))",
        color: "#fff",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        opacity: hasVideo ? (visible ? 1 : 0) : 1,
        pointerEvents: hasVideo ? (visible ? "auto" : "none") : "auto",
        transition: "opacity 150ms ease",
      }}
    >
      <div
        onPointerDown={onProgressPointerDown}
        onPointerMove={onProgressPointerMove}
        style={{
          height: 24,
          position: "relative",
          cursor: "pointer",
        }}
        aria-label="Seek"
        role="slider"
        aria-valuemin={0}
        aria-valuemax={duration || 0}
        aria-valuenow={currentTime}
      >
        <div
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            top: "75%",
            height: 6,
            background: "rgba(255,255,255,0.3)",
            borderRadius: 3,
            transform: "translateY(-50%)",
            pointerEvents: "none",
          }}
        />
        <div
          style={{
            position: "absolute",
            left: 0,
            top: "75%",
            height: 6,
            width: `${progressPercent}%`,
            background: "#f00",
            borderRadius: 3,
            transform: "translateY(-50%)",
            pointerEvents: "none",
          }}
        />
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          justifyContent: "space-between",
          minHeight: 32,
        }}
      >
        <button
          type="button"
          onClick={onTogglePlay}
          style={buttonStyle}
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? "⏸" : "▶"}
        </button>

        <span style={{ fontVariantNumeric: "tabular-nums" }}>
          {currentTimeLabel} / {durationLabel}
        </span>

        {hasAudio && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              marginLeft: 12,
              minWidth: 100,
            }}
          >
            <button
              type="button"
              onClick={onToggleMute}
              style={buttonStyle}
              aria-label={muted ? "Unmute" : "Mute"}
            >
              {volumeIcon}
            </button>
            <div
              onPointerDown={onVolumePointerDown}
              onPointerMove={onVolumePointerMove}
              style={{
                height: 6,
                flex: 1,
                background: "rgba(255,255,255,0.3)",
                borderRadius: 3,
                position: "relative",
                cursor: "pointer",
              }}
              aria-label="Volume"
              role="slider"
              aria-valuemin={0}
              aria-valuemax={1}
              aria-valuenow={muted ? 0 : volumePercent / 100}
            >
            <div
              style={{
                position: "absolute",
                left: 0,
                top: 0,
                bottom: 0,
                width: `${volumePercent}%`,
                background: "#fff",
                borderRadius: 3,
                pointerEvents: "none",
              }}
            />
            </div>
          </div>
        )}

        <div style={{ flex: 1 }} />

        <button
          type="button"
          onClick={onToggleFullscreen}
          style={buttonStyle}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
        >
          {isFullscreen ? "⤡" : "⛶"}
        </button>
      </div>
    </div>
  );
};

const buttonStyle: React.CSSProperties = {
  appearance: "none",
  background: "rgba(255,255,255,0.15)",
  color: "#fff",
  border: "none",
  borderRadius: 6,
  padding: "6px 6px",
  cursor: "pointer",
  fontSize: 14,
  lineHeight: 1,
  width: "30px",
};

export default ControlsOverlay;
