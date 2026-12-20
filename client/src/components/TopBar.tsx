import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Hand, LogOut, RefreshCw, Settings, ShieldCheck, Undo2, X } from "lucide-react";
import type { FpsMode, Role } from "../types";

interface TopBarProps {
  roomName: string;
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

export function TopBar({
  roomName,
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
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  const canRespond = (isController || isHost) && hasPendingRequest;
  const canRequest = !isController;
  const canTakeBack = isHost && !isController;

  return (
    <header className="relative z-30 flex h-12 shrink-0 items-center justify-between border-b border-border bg-surface px-3 text-xs">
      <div className="flex min-w-0 items-center gap-2 font-semibold tracking-tight text-ink">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to rooms"
          className="inline-flex items-center justify-center rounded border border-border bg-bg p-1 text-muted transition-colors hover:border-accent hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${connected ? "bg-accent" : "bg-muted"}`}
          title={connected ? "Socket connected" : "Socket disconnected"}
        />
        <span className="truncate">{roomName}</span>
      </div>

      <div className="flex items-center gap-1.5">
        {isController && !canRespond && (
          <span className="inline-flex items-center gap-1 rounded border border-border bg-bg px-2 py-1 text-accent">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">In Control</span>
          </span>
        )}

        {canRequest && !isPendingSelf && (
          <button
            type="button"
            disabled={!connected}
            onClick={onRequestControl}
            className="inline-flex items-center gap-1 rounded border border-border bg-bg px-2.5 py-1 text-ink transition-colors hover:border-accent disabled:opacity-50"
          >
            <Hand className="h-3.5 w-3.5" />
            <span>Request</span>
          </button>
        )}

        {canRequest && isPendingSelf && (
          <span className="inline-flex items-center rounded border border-border bg-bg px-2.5 py-1 text-muted">
            Requested
          </span>
        )}

        {canRespond && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onRespondControl(true)}
              className="rounded bg-accent px-2.5 py-1 font-medium text-bg transition-opacity hover:opacity-90"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={() => onRespondControl(false)}
              className="inline-flex items-center rounded border border-border bg-bg p-1 text-muted hover:text-ink"
              aria-label="Deny control request"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {canTakeBack && (
          <button
            type="button"
            onClick={onTakeBack}
            className="inline-flex items-center gap-1 rounded border border-accent bg-bg px-2 py-1 text-accent transition-colors hover:bg-accent hover:text-bg"
            aria-label="Take Back"
          >
            <Undo2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Take Back</span>
          </button>
        )}

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="Settings"
            aria-expanded={menuOpen}
            className={`inline-flex items-center justify-center rounded border p-1.5 transition-colors ${
              menuOpen
                ? "border-accent bg-bg text-accent"
                : "border-border bg-bg text-muted hover:text-ink"
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          {menuOpen && (
            <div className="absolute top-full right-0 z-40 mt-2 w-48 space-y-2.5 rounded-lg border border-border bg-surface p-2.5 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onOpenRoomSettings();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-border bg-bg py-1.5 text-ink transition-colors hover:border-accent"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Room Settings</span>
              </button>

              <div className="space-y-1">
                <span className="text-[11px] font-medium text-muted">Role</span>
                <div className="grid grid-cols-2 overflow-hidden rounded border border-border bg-bg">
                  {ROLE_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => onRoleChange(option)}
                      className={`py-1.5 capitalize transition-colors ${
                        role === option
                          ? "bg-accent font-medium text-bg"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              </div>

              {role === "host" && (
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-muted">Frame Rate</span>
                  <div className="grid grid-cols-2 overflow-hidden rounded border border-border bg-bg">
                    {FPS_OPTIONS.map((option) => (
                      <button
                        key={option}
                        type="button"
                        disabled={fpsSwitching || !connected}
                        onClick={() => onFpsChange(option)}
                        className={`py-1.5 font-mono transition-colors disabled:opacity-50 ${
                          fps === option
                            ? "bg-border font-medium text-ink"
                            : "text-muted hover:text-ink"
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
                className="flex w-full items-center justify-center gap-1.5 rounded border border-border bg-bg py-1.5 text-ink transition-colors hover:border-accent"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Reconnect Stream</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onSignOut();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-border bg-bg py-1.5 text-muted transition-colors hover:border-accent hover:text-ink"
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
