import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Hand, LogOut, RefreshCw, Settings, ShieldCheck, Undo2, X } from "lucide-react";
import type { FpsMode, Role } from "../types";

interface RoomHeaderProps {
  roomName: string;
  isLive: boolean;
  onBack: () => void;
  onSignOut: () => void;
  role: Role;
  onRoleChange: (role: Role) => void;
  fps: FpsMode;
  fpsSwitching: boolean;
  onFpsChange: (fps: FpsMode) => void;
  connected: boolean;
  isHost: boolean;
  isController: boolean;
  isPendingSelf: boolean;
  hasPendingRequest: boolean;
  onRequestControl: () => void;
  onRespondControl: (accept: boolean) => void;
  onTakeBack: () => void;
  onReconnectStream: () => void;
  onOpenRoomSettings: () => void;
}

const ROLE_OPTIONS: Role[] = ["host", "guest"];
const FPS_OPTIONS: FpsMode[] = [30, 60];
const ICON_BTN =
  "w-9 h-9 shrink-0 rounded-lg bg-bg-surface border border-border-hairline hover:border-border-strong hover:bg-bg-elevated flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors duration-150 cursor-pointer";
const ACTION_BTN =
  "h-9 px-3.5 rounded-lg bg-bg-surface border border-border-hairline hover:border-border-strong hover:bg-bg-elevated text-sm font-medium text-text-primary inline-flex items-center gap-2 transition-all duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed";

export function RoomHeader({
  roomName,
  isLive,
  onBack,
  onSignOut,
  role,
  onRoleChange,
  fps,
  fpsSwitching,
  onFpsChange,
  connected,
  isHost,
  isController,
  isPendingSelf,
  hasPendingRequest,
  onRequestControl,
  onRespondControl,
  onTakeBack,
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

  const canRespond = (isController || isHost) && hasPendingRequest;
  const canRequest = !isController;
  const canTakeBack = isHost && !isController;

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

      <div className="flex items-center gap-2.5 shrink-0">
        {isController && !canRespond && (
          <span className="h-9 px-3.5 rounded-lg bg-bg-surface border border-border-strong text-sm font-medium text-champagne inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4" />
            <span className="hidden sm:inline">In Control</span>
          </span>
        )}

        {canRequest && !isPendingSelf && (
          <button
            type="button"
            disabled={!connected}
            onClick={onRequestControl}
            className={ACTION_BTN}
          >
            <Hand className="w-4 h-4 text-text-secondary" />
            <span className="hidden sm:inline">Request Control</span>
            <span className="sm:hidden">Request</span>
          </button>
        )}

        {canRequest && isPendingSelf && (
          <span className="h-9 px-3.5 rounded-lg bg-bg-surface border border-border-hairline text-sm font-medium text-text-muted inline-flex items-center gap-2">
            <Hand className="w-4 h-4" />
            <span>Requested</span>
          </span>
        )}

        {canRespond && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onRespondControl(true)}
              className="h-9 px-3.5 rounded-lg bg-alabaster hover:bg-alabaster-hover text-bg-base text-sm font-medium transition-all duration-150 active:scale-[0.98] cursor-pointer"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={() => onRespondControl(false)}
              aria-label="Deny control request"
              className={ICON_BTN}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {canTakeBack && (
          <button
            type="button"
            onClick={onTakeBack}
            aria-label="Take Back"
            className="h-9 px-3.5 rounded-lg bg-bg-surface border border-champagne/40 hover:border-champagne hover:bg-champagne-dim text-sm font-medium text-champagne inline-flex items-center gap-2 transition-all duration-150 active:scale-[0.98] cursor-pointer"
          >
            <Undo2 className="w-4 h-4" />
            <span className="hidden sm:inline">Take Back</span>
          </button>
        )}

        <div ref={menuRef} className="relative">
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
            <div className="absolute top-full right-0 z-40 mt-2 w-52 space-y-2.5 rounded-xl border border-border-hairline bg-bg-surface p-2.5 shadow-2xl text-xs flero-form-in">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenRoomSettings();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-border-hairline bg-bg-base py-1.5 text-text-primary transition-colors hover:border-border-strong hover:bg-bg-elevated cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5 text-text-secondary" />
                <span>Room Settings</span>
              </button>

              <div className="space-y-1">
                <span className="text-[11px] font-medium text-text-muted">Role</span>
                <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-border-hairline bg-bg-base">
                  {ROLE_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => onRoleChange(option)}
                      className={`py-1.5 capitalize transition-colors cursor-pointer ${
                        role === option
                          ? "bg-alabaster font-medium text-bg-base"
                          : "text-text-secondary hover:text-text-primary"
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              {role === "host" && (
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-text-muted">Frame Rate</span>
                  <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-border-hairline bg-bg-base">
                    {FPS_OPTIONS.map((option) => (
                      <button
                        key={option}
                        type="button"
                        disabled={fpsSwitching || !connected}
                        onClick={() => onFpsChange(option)}
                        className={`py-1.5 font-mono transition-colors cursor-pointer disabled:opacity-45 ${
                          fps === option
                            ? "bg-bg-elevated font-medium text-text-primary"
                            : "text-text-muted hover:text-text-primary"
                        }`}
                      >
                        {option} FPS
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  onReconnectStream();
                  setMenuOpen(false);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-border-hairline bg-bg-base py-1.5 text-text-primary transition-colors hover:border-border-strong hover:bg-bg-elevated cursor-pointer"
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
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-border-hairline bg-bg-base py-1.5 text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary cursor-pointer"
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
