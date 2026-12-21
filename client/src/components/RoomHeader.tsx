import { useEffect, useRef, useState } from "react";
import { ArrowLeft, LogOut, RefreshCw, Settings } from "lucide-react";

interface RoomHeaderProps {
  roomName: string;
  isLive: boolean;
  connected: boolean;
  canManageRoom: boolean;
  onBack: () => void;
  onSignOut: () => void;
  onReconnectStream: () => void;
  onOpenRoomSettings: () => void;
}

const ICON_BTN =
  "w-9 h-9 shrink-0 rounded-lg bg-bg-surface border border-border-hairline hover:border-border-strong hover:bg-bg-elevated flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors duration-150 cursor-pointer";

export function RoomHeader({
  roomName,
  isLive,
  connected,
  canManageRoom,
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
    </header>
  );
}
