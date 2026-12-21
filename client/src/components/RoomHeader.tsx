import { useEffect, useRef, useState } from "react";
import { ArrowLeft, LogOut, RefreshCw, Settings } from "lucide-react";
import type { PublicControlState } from "../hooks/useRemoteControl";

interface RoomHeaderProps {
  roomName: string;
  isLive: boolean;
  connected: boolean;
  canManageRoom: boolean;
  isLocalHost: boolean;
  captureMode: "display" | "tab" | null;
  fps: 30 | 60;
  controlState: PublicControlState;
  isController: boolean;
  hostSelfControl: boolean;
  isPendingSelf: boolean;
  hasPendingRequest: boolean;
  onSetFps: (nextFps: 30 | 60) => void;
  onRequestControl: () => void;
  onRespondControl: (accept: boolean) => void;
  onRevokeControl: () => void;
  onDisableHostControl: () => void;
  onBack: () => void;
  onSignOut: () => void;
  onReconnectStream: () => void;
  onOpenRoomSettings: () => void;
}

const ICON_BTN =
  "w-9 h-9 shrink-0 rounded-lg bg-bg-surface border border-border-hairline hover:border-border-strong hover:bg-bg-elevated flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors duration-150 cursor-pointer";
const ACTION_BTN =
  "h-8 px-2.5 rounded-lg border border-border-hairline bg-[#111110] text-xs text-text-primary hover:border-border-strong transition-colors cursor-pointer shrink-0";

function ControlActions({
  isLive,
  isLocalHost,
  captureMode,
  controlState,
  isController,
  hostSelfControl,
  isPendingSelf,
  hasPendingRequest,
  onRequestControl,
  onRespondControl,
  onRevokeControl,
  onDisableHostControl,
}: Pick<
  RoomHeaderProps,
  | "isLive"
  | "isLocalHost"
  | "captureMode"
  | "controlState"
  | "isController"
  | "hostSelfControl"
  | "isPendingSelf"
  | "hasPendingRequest"
  | "onRequestControl"
  | "onRespondControl"
  | "onRevokeControl"
  | "onDisableHostControl"
>) {
  if (!isLive) return null;

  if (isLocalHost && captureMode === "tab") {
    if (hasPendingRequest) {
      return (
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-text-muted hidden sm:inline truncate max-w-[160px]">
            {controlState.pendingRequestName} wants control
          </span>
          <button
            type="button"
            onClick={() => onRespondControl(true)}
            className="h-8 px-2.5 rounded-lg bg-[#FF4F1F] text-black text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer shrink-0"
          >
            Accept
          </button>
          <button type="button" onClick={() => onRespondControl(false)} className={ACTION_BTN}>
            Deny
          </button>
        </div>
      );
    }
    if (controlState.controllerSocketId) {
      return (
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-text-secondary hidden sm:inline truncate max-w-[140px]">
            Control: {controlState.controllerName}
          </span>
          <button
            type="button"
            onClick={onRevokeControl}
            className="h-8 px-2.5 rounded-lg border border-red-500/50 text-red-400 hover:bg-red-500/10 text-xs font-medium transition-colors cursor-pointer shrink-0"
          >
            Revoke
          </button>
        </div>
      );
    }
    if (hostSelfControl) {
      return (
        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary shrink-0">
            <span className="w-2 h-2 rounded-full bg-[#FF4F1F]" />
            <span className="hidden sm:inline">Controlling Tab</span>
          </span>
          <button type="button" onClick={onDisableHostControl} className={ACTION_BTN}>
            Stop Control
          </button>
        </div>
      );
    }
    return null;
  }

  if (isLocalHost || !controlState.hostReady) return null;

  if (isController) {
    return (
      <div className="flex items-center gap-2 shrink-0">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-primary shrink-0">
          <span className="w-2 h-2 rounded-full bg-[#FF4F1F]" />
          <span className="hidden sm:inline">In Control</span>
        </span>
        <button type="button" onClick={onRevokeControl} className={ACTION_BTN}>
          Release
        </button>
      </div>
    );
  }

  if (isPendingSelf) {
    return (
      <span className="h-8 px-2.5 inline-flex items-center rounded-lg border border-border-hairline bg-[#111110] text-xs text-text-muted shrink-0">
        Requested...
      </span>
    );
  }

  return (
    <button type="button" onClick={onRequestControl} className={ACTION_BTN}>
      Request Control
    </button>
  );
}

export function RoomHeader({
  roomName,
  isLive,
  connected,
  canManageRoom,
  isLocalHost,
  captureMode,
  fps,
  controlState,
  isController,
  hostSelfControl,
  isPendingSelf,
  hasPendingRequest,
  onSetFps,
  onRequestControl,
  onRespondControl,
  onRevokeControl,
  onDisableHostControl,
  onBack,
  onSignOut,
  onReconnectStream,
  onOpenRoomSettings,
}: RoomHeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className="relative z-30 h-16 shrink-0 border-b border-border-hairline px-4 lg:px-6 flex items-center justify-between gap-3 bg-bg-base/95">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to rooms"
          className={`${ICON_BTN} transition-all active:scale-95`}
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <h1 className="text-lg font-semibold tracking-[-0.02em] text-text-primary truncate">
          {roomName}
        </h1>

        <span
          title={connected ? "Live socket connected" : "Socket disconnected"}
          className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-bg-surface border border-border-hairline text-[11px] font-mono font-medium tracking-[0.16em] uppercase text-text-secondary shrink-0"
        >
          <span
            className={`w-2 h-2 rounded-full ${isLive ? "bg-live flero-pulse-dot" : "bg-text-muted"}`}
          />
          {isLive ? "LIVE" : "OFFLINE"}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <ControlActions
          isLive={isLive}
          isLocalHost={isLocalHost}
          captureMode={captureMode}
          controlState={controlState}
          isController={isController}
          hostSelfControl={hostSelfControl}
          isPendingSelf={isPendingSelf}
          hasPendingRequest={hasPendingRequest}
          onRequestControl={onRequestControl}
          onRespondControl={onRespondControl}
          onRevokeControl={onRevokeControl}
          onDisableHostControl={onDisableHostControl}
        />

        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="Settings"
            aria-expanded={menuOpen}
            className={`${ICON_BTN} ${menuOpen ? "border-border-strong bg-bg-elevated text-text-primary" : ""}`}
          >
            <Settings className="w-4 h-4" />
          </button>

          {menuOpen && (
            <div className="absolute top-full right-0 z-40 mt-2 w-48 space-y-2 rounded-xl border border-border-hairline bg-bg-surface p-2 shadow-2xl text-xs flero-form-in">
              {isLocalHost && isLive && (
                <div className="grid grid-cols-2 gap-1 rounded-lg border border-border-hairline bg-[#0A0A0B] p-1">
                  {([30, 60] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => onSetFps(value)}
                      className={`rounded-md border px-2 py-1.5 text-[11px] font-mono font-medium transition-colors cursor-pointer ${
                        fps === value
                          ? "border-[#FF4F1F] bg-[#FF4F1F] text-[#0A0A0B]"
                          : "border-transparent bg-[#111110] text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {value} FPS
                    </button>
                  ))}
                </div>
              )}

              {canManageRoom && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenRoomSettings();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg border border-border-hairline bg-bg-base px-3 py-2 text-text-primary transition-colors hover:border-border-strong hover:bg-bg-elevated cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5 text-text-secondary" />
                  <span>Room Settings</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onReconnectStream();
                  setMenuOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-lg border border-border-hairline bg-bg-base px-3 py-2 text-text-primary transition-colors hover:border-border-strong hover:bg-bg-elevated cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5 text-text-secondary" />
                <span>Reconnect Stream</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSignOut();
                }}
                className="flex w-full items-center gap-2 rounded-lg border border-border-hairline bg-bg-base px-3 py-2 text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
