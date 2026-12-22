import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Maximize, Minimize, Volume1, Volume2, VolumeX, X } from "lucide-react";
import { HostExtensionCard } from "./HostExtensionCard";
import type { MouseButton, RemoteInputEvent } from "../lib/extensionBridge";
import { canHostStream } from "../utils/device";

interface VideoStageProps {
  stream: MediaStream | null;
  isLive: boolean;
  isLocalHost: boolean;
  isRoomOwner: boolean;
  isController: boolean;
  canClickToControlHost: boolean;
  onEnableHostControl: (initialClick?: {
    nx: number;
    ny: number;
    button: "left" | "middle" | "right";
    clickCount: 1 | 2;
  }) => Promise<boolean>;
  sendInput: (input: RemoteInputEvent) => void;
  extensionInstalled: boolean;
  extensionChecked: boolean;
  captureMode: "display" | "tab" | null;
  virtualCursor?: { nx: number; ny: number };
  showVirtualCursor?: boolean;
  error?: string | null;
  stopStream: () => void;
}

interface VideoRenderRect {
  renderW: number;
  renderH: number;
  offsetX: number;
  offsetY: number;
}

const MOUSE_BUTTON_MAP: Record<number, MouseButton> = {
  0: "left",
  1: "middle",
  2: "right",
};

function getVideoRenderRect(video: HTMLVideoElement): VideoRenderRect | null {
  const { videoWidth, videoHeight } = video;
  const rect = video.getBoundingClientRect();
  if (!videoWidth || !videoHeight || !rect.width || !rect.height) return null;

  const videoRatio = videoWidth / videoHeight;
  const boxRatio = rect.width / rect.height;
  const renderW = videoRatio > boxRatio ? rect.width : rect.height * videoRatio;
  const renderH = videoRatio > boxRatio ? rect.width / videoRatio : rect.height;

  return {
    renderW,
    renderH,
    offsetX: (rect.width - renderW) / 2,
    offsetY: (rect.height - renderH) / 2,
  };
}

function getVideoCoords(
  video: HTMLVideoElement,
  clientX: number,
  clientY: number,
): { nx: number; ny: number } | null {
  const render = getVideoRenderRect(video);
  if (!render) return null;
  const rect = video.getBoundingClientRect();

  const relX = clientX - (rect.left + render.offsetX);
  const relY = clientY - (rect.top + render.offsetY);
  if (relX < 0 || relX > render.renderW || relY < 0 || relY > render.renderH) return null;

  return {
    nx: Math.min(1, Math.max(0, relX / render.renderW)),
    ny: Math.min(1, Math.max(0, relY / render.renderH)),
  };
}

function VolumeIcon({ muted, volume }: { muted: boolean; volume: number }) {
  if (muted || volume === 0) return <VolumeX className="w-[18px] h-[18px]" />;
  if (volume < 0.5) return <Volume1 className="w-[18px] h-[18px]" />;
  return <Volume2 className="w-[18px] h-[18px]" />;
}

export function VideoStage({
  stream,
  isLive,
  isLocalHost,
  isRoomOwner,
  isController,
  canClickToControlHost,
  onEnableHostControl,
  sendInput,
  extensionInstalled,
  extensionChecked,
  virtualCursor,
  showVirtualCursor = false,
  error,
  stopStream,
}: VideoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const [muted, setMuted] = useState(true);
  const [volume, setVolume] = useState(0.8);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dismissedError, setDismissedError] = useState<string | null>(null);
  const [videoRect, setVideoRect] = useState<VideoRenderRect | null>(null);
  const hostSupported = useMemo(() => canHostStream(), []);

  const isStreamLive = isLive && stream !== null;
  const canControl = isController && isStreamLive;
  const effectiveMuted = isLocalHost ? true : muted;
  const sliderPct = Math.round((effectiveMuted ? 0 : volume) * 100);
  const renderVirtualCursor = showVirtualCursor && isStreamLive && Boolean(virtualCursor);

  useEffect(() => {
    if (!renderVirtualCursor) return;
    const video = videoRef.current;
    if (!video) return;
    const syncRect = () => setVideoRect(getVideoRenderRect(video));
    syncRect();
    const observer = new ResizeObserver(syncRect);
    observer.observe(video);
    video.addEventListener("loadedmetadata", syncRect);
    return () => {
      observer.disconnect();
      video.removeEventListener("loadedmetadata", syncRect);
    };
  }, [renderVirtualCursor, stream]);

  useEffect(() => {
    const syncFs = () => setIsFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", syncFs);
    return () => document.removeEventListener("fullscreenchange", syncFs);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!stream) {
      video.srcObject = null;
      return;
    }
    if (video.srcObject !== stream) video.srcObject = stream;
    if (isLocalHost) {
      video.muted = true;
      video.volume = 0;
    }
    void video.play().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === "NotAllowedError" && !video.muted) {
        video.muted = true;
        setMuted(true);
        void video.play().catch(() => {});
      }
    });
  }, [isLocalHost, stream]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = effectiveMuted;
    video.volume = isLocalHost ? 0 : volume;
  }, [effectiveMuted, isLocalHost, volume, stream]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !canControl) return;
    const onWheel = (e: WheelEvent) => {
      const video = videoRef.current;
      if (!video) return;
      e.preventDefault();
      const coords = getVideoCoords(video, e.clientX, e.clientY);
      if (!coords) return;
      sendInput({ kind: "wheel", ...coords, deltaX: e.deltaX, deltaY: e.deltaY });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [canControl, sendInput]);

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canControl || !videoRef.current) return;
    const coords = getVideoCoords(videoRef.current, e.clientX, e.clientY);
    if (coords) sendInput({ kind: "move", ...coords });
  };

  const handlePointerButton = (
    kind: "down" | "up",
    e: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const video = videoRef.current;
    if (!video) return;
    const button = MOUSE_BUTTON_MAP[e.button];
    if (!button) return;

    if (kind === "down" && !isController && canClickToControlHost && isStreamLive) {
      const coords = getVideoCoords(video, e.clientX, e.clientY);
      if (!coords) return;
      containerRef.current?.focus();
      void onEnableHostControl({
        nx: coords.nx,
        ny: coords.ny,
        button,
        clickCount: e.detail >= 2 ? 2 : 1,
      });
      return;
    }

    if (!canControl) return;
    if (kind === "down") containerRef.current?.focus();
    const coords = getVideoCoords(video, e.clientX, e.clientY);
    if (!coords) return;
    sendInput({ kind, ...coords, button, clickCount: e.detail >= 2 ? 2 : 1 });
  };

  const handleKey = (kind: "keydown" | "keyup", e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!canControl || e.key === "F2") return;
    if (!(e.key === "Escape" && isFullscreen)) e.preventDefault();
    sendInput({
      kind,
      key: e.key,
      code: e.code,
      keyCode: e.keyCode || e.which,
      text: e.key.length === 1 ? e.key : undefined,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
    });
  };

  const handleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen();
  };

  const isHost = isLocalHost || isRoomOwner;
  const isDesktopHost = isHost && hostSupported;
  const isMobileHost = isHost && !hostSupported;
  const showExtensionSetup =
    !isLive && isDesktopHost && extensionChecked && !extensionInstalled;

  const overlayTitle = (() => {
    if (error && isLive) return "Unable to join stream";
    if (isLive) return "Connecting to stream...";
    return "Stream offline";
  })();

  const overlayCopy = (() => {
    if (error) return error;
    if (isLive) return "Establishing peer-to-peer connection with the host.";
    if (isDesktopHost) {
      if (!extensionChecked) return "Checking extension...";
      return 'Open your target tab and click "Share This Tab to Flero" in the Flero Host extension.';
    }
    if (isMobileHost) return "";
    return "Waiting for the host to start streaming.";
  })();

  return (
    <section className="shrink-0 lg:flex-1 min-h-0 p-3 sm:p-4 lg:p-5 flex flex-col">
      <div className="lg:flex-1 min-h-0 rounded-2xl bg-[#000000] border border-border-hairline overflow-hidden flex flex-col flero-form-in">
        <div
          ref={containerRef}
          tabIndex={canControl ? 0 : undefined}
          onPointerMove={handlePointerMove}
          onPointerDown={(e) => handlePointerButton("down", e)}
          onPointerUp={(e) => handlePointerButton("up", e)}
          onContextMenu={(e) => {
            if (canControl) e.preventDefault();
          }}
          onKeyDown={(e) => handleKey("keydown", e)}
          onKeyUp={(e) => handleKey("keyup", e)}
          className={`relative aspect-video lg:aspect-auto lg:flex-1 min-h-0 bg-black flex items-center justify-center overflow-hidden ${
            canControl ? "outline-none focus:ring-1 focus:ring-[#FF4F1F]/60" : ""
          } ${canClickToControlHost ? "cursor-pointer" : ""}`}
        >
          <video
            ref={videoRef}
            autoPlay
            muted={effectiveMuted}
            playsInline
            className="w-full h-full object-contain"
          />

          {renderVirtualCursor && virtualCursor && videoRect && (
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 z-10 m-0 p-0 lg:hidden"
              style={{
                display: "block",
                transform: `translate3d(${videoRect.offsetX + virtualCursor.nx * videoRect.renderW}px, ${videoRect.offsetY + virtualCursor.ny * videoRect.renderH}px, 0)`,
              }}
            >
              <path
                d="M0 0 L0 16 L4.5 12.2 L7.6 18.5 L10 17.3 L6.9 11 L13 11 Z"
                fill="#F2F1EC"
                stroke="#0A0A0B"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
          )}

          {isStreamLive && error && error !== dismissedError && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 rounded-lg border border-border-hairline bg-[#111110]/95 px-3 py-2 text-xs text-text-primary"
            >
              <span className="flex items-center gap-2 min-w-0">
                <span className="w-1.5 h-1.5 shrink-0 rounded-full bg-[#FF4F1F]" />
                <span className="truncate">{error}</span>
              </span>
              <button
                type="button"
                aria-label="Dismiss error"
                onClick={() => setDismissedError(error)}
                className="shrink-0 text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!isStreamLive && (
            <div className="absolute inset-0 bg-[#0b0b0d] flex flex-col items-center justify-center px-6 text-center flero-form-in">
              {showExtensionSetup ? (
                <>
                  {error && <p className="mb-3 max-w-md text-xs text-live">{error}</p>}
                  <HostExtensionCard />
                </>
              ) : (
                <>
                  <p className="text-xl font-semibold tracking-[-0.02em] text-text-primary">
                    {overlayTitle}
                  </p>
                  {overlayCopy && (
                    <p
                      className={`text-sm mt-1.5 max-w-sm ${
                        error ? "text-live" : "text-text-secondary"
                      }`}
                    >
                      {overlayCopy}
                    </p>
                  )}
                  {!isLive && isMobileHost && (
                    <p className="mt-5 max-w-sm rounded-lg border border-border-hairline bg-[#111110] px-3.5 py-2.5 text-xs text-text-secondary">
                      Hosting requires a desktop Chromium browser (Chrome, Edge, Brave). You can still watch and chat on mobile.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        <div className="h-14 shrink-0 px-4 bg-bg-base/95 border-t border-border-hairline flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={isLocalHost}
              onClick={() => setMuted((prev) => !prev)}
              aria-label={effectiveMuted ? "Unmute" : "Mute"}
              title={isLocalHost ? "Host preview muted to prevent echo" : undefined}
              className="text-text-secondary hover:text-text-primary transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <VolumeIcon muted={effectiveMuted} volume={volume} />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              disabled={isLocalHost}
              value={effectiveMuted ? 0 : volume}
              aria-label="Volume"
              title={isLocalHost ? "Host preview muted to prevent echo" : undefined}
              onChange={(e) => {
                if (isLocalHost) return;
                const next = Number(e.target.value);
                setVolume(next);
                if (next > 0 && muted) setMuted(false);
              }}
              style={{ "--volume-pct": `${sliderPct}%` } as CSSProperties}
              className="flero-volume-slider w-24 sm:w-28 h-1 accent-alabaster cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          <div className="flex items-center gap-3">
            {isLocalHost && isStreamLive && (
              <button
                type="button"
                onClick={stopStream}
                className="h-9 px-4 rounded-lg bg-bg-surface border border-border-hairline hover:border-border-strong hover:bg-bg-elevated text-sm font-medium text-text-primary transition-all duration-150 active:scale-[0.98] cursor-pointer flero-control-in"
              >
                Stop Stream
              </button>
            )}
            <button
              type="button"
              onClick={handleFullscreen}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              className="w-9 h-9 rounded-lg hover:bg-bg-elevated text-text-secondary hover:text-text-primary flex items-center justify-center transition-all duration-150 active:scale-95 cursor-pointer"
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
