import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Maximize, Minimize, Volume1, Volume2, VolumeX } from "lucide-react";
import { WHEP_URL } from "../lib/config";
import { socket } from "../lib/socket";
import type { FpsMode, Role, Room } from "../types";

export type StreamStatus = "connecting" | "live" | "offline";

interface VideoStageProps {
  room: Room;
  onToggleLive: (live: boolean) => void;
  role: Role;
  fps: FpsMode;
  isController: boolean;
  virtualCursor: { nx: number; ny: number };
  reconnectSignal?: number;
  onStatusChange?: (status: StreamStatus) => void;
}

type LowLatencyReceiver = RTCRtpReceiver & {
  playoutDelayHint?: number;
  jitterBufferTarget?: number;
};

interface VideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

const KEY_TO_VK: Record<string, number> = {
  Backspace: 0x08, Enter: 0x0d, Escape: 0x1b, " ": 0x20,
  ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
  f: 0x46, j: 0x4a, k: 0x4b, l: 0x4c, m: 0x4d,
};
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
const CURSOR_PATH = "M0 0 L0 15 L4.2 11.2 L7.1 17.2 L9.3 16.1 L6.4 10.2 L12 10.2 Z";

function parseIceServers(header: string | null): RTCIceServer[] {
  if (!header) return [];
  const servers: RTCIceServer[] = [];
  for (const entry of header.split(/,(?=\s*<)/)) {
    const url = entry.match(/<([^>]+)>/)?.[1]?.trim();
    if (!url || !/;\s*rel=["']?ice-server["']?/i.test(entry)) continue;
    const server: RTCIceServer = { urls: url };
    const user = entry.match(/;\s*username=(?:"([^"]*)"|([^;\s]*))/i);
    const cred = entry.match(/;\s*credential=(?:"([^"]*)"|([^;\s]*))/i);
    if (user?.[1] ?? user?.[2]) server.username = user[1] ?? user[2];
    if (cred?.[1] ?? cred?.[2]) server.credential = cred[1] ?? cred[2];
    servers.push(server);
  }
  return servers;
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 2000): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    pc.addEventListener("icegatheringstatechange", onState);
  });
}

function computeVideoBox(video: HTMLVideoElement): VideoBox {
  const rect = video.getBoundingClientRect();
  if (!rect.width || !rect.height) return { left: 0, top: 0, width: 0, height: 0 };
  const videoRatio = (video.videoWidth || rect.width) / (video.videoHeight || rect.height);
  if (videoRatio > rect.width / rect.height) {
    const height = rect.width / videoRatio;
    return { left: 0, top: (rect.height - height) / 2, width: rect.width, height };
  }
  const width = rect.height * videoRatio;
  return { left: (rect.width - width) / 2, top: 0, width, height: rect.height };
}

function getNormalizedPoint(video: HTMLVideoElement, cx: number, cy: number) {
  const rect = video.getBoundingClientRect();
  const box = computeVideoBox(video);
  if (!box.width || !box.height) return null;
  const nx = Math.min(Math.max((cx - rect.left - box.left) / box.width, 0), 1);
  const ny = Math.min(Math.max((cy - rect.top - box.top) / box.height, 0), 1);
  return { nx, ny };
}

function VolumeIcon({ muted, volume }: { muted: boolean; volume: number }) {
  if (muted || volume === 0) return <VolumeX className="w-[18px] h-[18px]" />;
  if (volume < 0.5) return <Volume1 className="w-[18px] h-[18px]" />;
  return <Volume2 className="w-[18px] h-[18px]" />;
}

export function VideoStage({
  room, onToggleLive, role, fps, isController, virtualCursor, reconnectSignal = 0, onStatusChange,
}: VideoStageProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const resourceUrlRef = useRef<string | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const prevFpsRef = useRef<FpsMode>(fps);
  const lastMoveRef = useRef(0);

  const [status, setStatus] = useState<StreamStatus>("offline");
  const [muted, setMuted] = useState(true);
  const [volume, setVolume] = useState(0.8);
  const [attempt, setAttempt] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoBox, setVideoBox] = useState<VideoBox>({ left: 0, top: 0, width: 0, height: 0 });
  const [portalActive, setPortalActive] = useState(false);
  const [portalPos, setPortalPos] = useState<{ nx: number; ny: number } | null>(null);

  const isLive = room.is_live;
  const whepUrl = room.whep_url || WHEP_URL;
  const canForwardInput = isController && role === "guest";
  const canEnterPortal = isController && role === "host" && isLive && !portalActive;
  const effectiveStatus: StreamStatus = isLive ? status : "offline";
  const showPortal = isLive && portalActive;
  const effectiveMuted = role === "host" ? true : muted;
  const sliderPct = Math.round((effectiveMuted ? 0 : volume) * 100);

  useEffect(() => {
    onStatusChange?.(effectiveStatus);
  }, [effectiveStatus, onStatusChange]);

  useEffect(() => {
    const syncFs = () => setIsFullscreen(document.fullscreenElement === containerRef.current);
    document.addEventListener("fullscreenchange", syncFs);
    return () => document.removeEventListener("fullscreenchange", syncFs);
  }, []);

  useEffect(() => {
    if (!isLive) return;
    const onPortalState = (state: { active: boolean }) => {
      setPortalActive(state.active);
      if (!state.active) setPortalPos(null);
    };
    const onPortalCursor = (pos: { nx: number; ny: number }) => setPortalPos(pos);
    socket.on("portal:state", onPortalState);
    socket.on("portal:cursor", onPortalCursor);
    return () => {
      socket.off("portal:state", onPortalState);
      socket.off("portal:cursor", onPortalCursor);
      setPortalActive(false);
      setPortalPos(null);
    };
  }, [isLive]);

  const teardown = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    pcRef.current?.close();
    pcRef.current = null;
    if (resourceUrlRef.current) {
      const url = resourceUrlRef.current;
      resourceUrlRef.current = null;
      void fetch(url, { method: "DELETE" }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!isLive || !video) return;
    const syncBox = () => setVideoBox(computeVideoBox(video));
    syncBox();
    const ro = new ResizeObserver(syncBox);
    ro.observe(video);
    video.addEventListener("loadedmetadata", syncBox);
    return () => {
      ro.disconnect();
      video.removeEventListener("loadedmetadata", syncBox);
    };
  }, [isLive]);

  useEffect(() => {
    if (prevFpsRef.current === fps) return;
    prevFpsRef.current = fps;
    if (!isLive) return;
    const timer = window.setTimeout(() => setAttempt((prev) => prev + 1), 600);
    return () => window.clearTimeout(timer);
  }, [fps, isLive]);

  useEffect(() => {
    if (!isLive) {
      teardown();
      if (videoRef.current) videoRef.current.srcObject = null;
      return;
    }
    let cancelled = false;
    teardown();

    const scheduleRetry = () => {
      if (cancelled || retryTimerRef.current !== null) return;
      setStatus("offline");
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setAttempt((prev) => prev + 1);
      }, 2000);
    };

    const start = async () => {
      setStatus("connecting");
      const pc = new RTCPeerConnection({ iceServers: DEFAULT_ICE_SERVERS });
      pcRef.current = pc;
      pc.addTransceiver("video", { direction: "recvonly" });
      pc.addTransceiver("audio", { direction: "recvonly" });
      pc.ontrack = (event) => {
        const receiver = event.receiver as LowLatencyReceiver;
        if ("playoutDelayHint" in receiver) receiver.playoutDelayHint = 0;
        if ("jitterBufferTarget" in receiver) receiver.jitterBufferTarget = 0;
        const stream = event.streams[0];
        if (videoRef.current && stream && videoRef.current.srcObject !== stream) {
          videoRef.current.srcObject = stream;
        }
      };
      pc.onconnectionstatechange = () => {
        if (cancelled) return;
        if (pc.connectionState === "connected") setStatus("live");
        else if (pc.connectionState === "failed" || pc.connectionState === "disconnected" || pc.connectionState === "closed") {
          scheduleRetry();
        }
      };
      try {
        await pc.setLocalDescription(await pc.createOffer());
        await waitForIceGathering(pc);
        if (cancelled || !pc.localDescription) return;
        const res = await fetch(whepUrl, {
          method: "POST",
          headers: { "Content-Type": "application/sdp" },
          body: pc.localDescription.sdp,
        });
        if (!res.ok) throw new Error(`WHEP failed: ${res.status}`);
        const location = res.headers.get("Location");
        if (location) resourceUrlRef.current = new URL(location, whepUrl).toString();
        const extra = parseIceServers(res.headers.get("Link"));
        if (extra.length > 0) {
          try { pc.setConfiguration({ iceServers: [...DEFAULT_ICE_SERVERS, ...extra] }); } catch { /* ignore */ }
        }
        const answerSdp = await res.text();
        if (!cancelled) await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      } catch {
        scheduleRetry();
      }
    };
    void start();
    return () => { cancelled = true; teardown(); };
  }, [attempt, reconnectSignal, room.id, isLive, teardown, whepUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = effectiveMuted;
    video.volume = volume;
  }, [effectiveMuted, volume, isLive]);

  const handlePointerMove = (e: React.PointerEvent<HTMLVideoElement>) => {
    if (!canForwardInput || !videoRef.current) return;
    const now = performance.now();
    if (now - lastMoveRef.current < 25) return;
    lastMoveRef.current = now;
    const point = getNormalizedPoint(videoRef.current, e.clientX, e.clientY);
    if (point) socket.emit("input:move", point);
  };

  const handlePointerButton = (e: React.PointerEvent<HTMLVideoElement>, action: "down" | "up") => {
    if (!canForwardInput) return;
    if (action === "down") containerRef.current?.focus();
    socket.emit("input:click", { button: e.button === 2 ? "right" : "left", action });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!canForwardInput) return;
    const vk = KEY_TO_VK[e.key] ?? KEY_TO_VK[e.key.toLowerCase()];
    if (!vk) return;
    e.preventDefault();
    socket.emit("input:key", { vk });
  };

  const handleVideoClick = (e: React.MouseEvent<HTMLVideoElement>) => {
    if (!canEnterPortal || !videoRef.current) return;
    const rect = videoRef.current.getBoundingClientRect();
    const point = getNormalizedPoint(videoRef.current, e.clientX, e.clientY);
    if (!point) return;
    const dpr = window.devicePixelRatio || 1;
    socket.emit("portal:enter", { nx: point.nx, ny: point.ny, stageW: rect.width * dpr, stageH: rect.height * dpr });
  };

  const handleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen();
  };

  const isHost = role === "host";
  const isStreamLive = isLive && effectiveStatus === "live";
  const isStarting = isLive && effectiveStatus !== "live";
  const showOverlay = !isStreamLive;
  const offlineCopy = isHost
    ? "Start broadcasting when you're ready to watch."
    : "Waiting for the host to start the broadcast.";

  return (
    <section className="shrink-0 lg:flex-1 min-h-0 p-3 sm:p-4 lg:p-5 flex flex-col">
      <div className="lg:flex-1 min-h-0 rounded-2xl bg-[#000000] border border-border-hairline overflow-hidden flex flex-col flero-form-in">
        <div
          ref={containerRef}
          tabIndex={0}
          onKeyDown={handleKeyDown}
          className="relative aspect-video lg:aspect-auto lg:flex-1 min-h-0 bg-black flex items-center justify-center overflow-hidden outline-none"
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            onClick={handleVideoClick}
            onPointerMove={handlePointerMove}
            onPointerDown={(e) => handlePointerButton(e, "down")}
            onPointerUp={(e) => handlePointerButton(e, "up")}
            onContextMenu={(e) => e.preventDefault()}
            onWheel={(e) => canForwardInput && socket.emit("input:scroll", { deltaY: -Math.sign(e.deltaY) * 120 })}
            className={`w-full h-full object-contain ${isController ? "cursor-crosshair" : "cursor-default"}`}
          />

          {showPortal && (
            <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-border-hairline bg-bg-base/80 px-3 py-1 text-[11px] font-medium text-text-primary">
              Controlling Display 2 · Press F2 to exit
            </div>
          )}

          {showPortal && portalPos && videoBox.width > 0 && (
            <svg
              aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" overflow="visible"
              style={{ transform: `translate3d(${videoBox.left + portalPos.nx * videoBox.width}px, ${videoBox.top + portalPos.ny * videoBox.height}px, 0)` }}
              className="pointer-events-none absolute top-0 left-0 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]"
            >
              <path d={CURSOR_PATH} fill="#f2f1ec" stroke="#111110" strokeWidth="1.5" strokeLinejoin="round" />
            </svg>
          )}

          {isController && videoBox.width > 0 && (
            <div style={{ left: videoBox.left, top: videoBox.top, width: videoBox.width, height: videoBox.height }} className="pointer-events-none absolute lg:hidden">
              <svg
                aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" overflow="visible"
                style={{ left: `${virtualCursor.nx * 100}%`, top: `${virtualCursor.ny * 100}%` }}
                className="absolute drop-shadow-[0_1px_2px_rgba(0,0,0,0.75)]"
              >
                <path d={CURSOR_PATH} fill="#f2f1ec" stroke="#111110" strokeWidth="1.5" strokeLinejoin="round" />
              </svg>
            </div>
          )}

          {showOverlay && (
            <div className="absolute inset-0 bg-black flex flex-col items-center justify-center px-6 text-center flero-form-in">
              <p className="text-xl font-semibold tracking-[-0.02em] text-text-primary">Stream offline</p>
              <p className="text-sm text-text-secondary mt-1.5 max-w-xs">{offlineCopy}</p>
              {isHost && (
                <button
                  type="button"
                  disabled={isStarting}
                  onClick={() => onToggleLive(true)}
                  className="mt-5 h-10 px-5 rounded-xl bg-alabaster hover:bg-alabaster-hover text-bg-base text-sm font-semibold inline-flex items-center gap-2 transition-all duration-150 active:scale-[0.98] disabled:opacity-60 cursor-pointer flero-btn-sheen"
                >
                  {isStarting ? "Starting..." : "Start Stream"}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="h-14 shrink-0 px-4 bg-bg-base/95 border-t border-border-hairline flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={role === "host"}
              onClick={() => setMuted((prev) => !prev)}
              aria-label={effectiveMuted ? "Unmute" : "Mute"}
              title={role === "host" ? "Host preview muted to prevent echo" : undefined}
              className="text-text-secondary hover:text-text-primary transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <VolumeIcon muted={effectiveMuted} volume={volume} />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              disabled={role === "host"}
              value={effectiveMuted ? 0 : volume}
              aria-label="Volume"
              title={role === "host" ? "Host preview muted to prevent echo" : undefined}
              onChange={(e) => {
                const next = Number(e.target.value);
                setVolume(next);
                if (next > 0 && muted) setMuted(false);
              }}
              style={{ "--volume-pct": `${sliderPct}%` } as CSSProperties}
              className="flero-volume-slider w-24 sm:w-28 h-1 accent-alabaster cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            />
          </div>

          <div className="flex items-center gap-3">
            {isHost && isStreamLive && (
              <button
                type="button"
                onClick={() => onToggleLive(false)}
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
