import { useEffect, useRef } from "react";
import { ChevronDown, ChevronUp, Keyboard, Move } from "lucide-react";
import { socket } from "../lib/socket";

interface CursorPos {
  nx: number;
  ny: number;
}

interface TrackpadProps {
  isController: boolean;
  cursor: CursorPos;
  onCursorChange: (next: CursorPos) => void;
}

const SCROLL_STEP = 120;
const SCROLL_REPEAT_MS = 90;
const TRACKPAD_SENSITIVITY = 0.85;

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function MouseButtonIcon({ side }: { side: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden="true"
    >
      <rect x="6" y="3" width="12" height="18" rx="6" />
      <path d="M12 3v7M6 10h12" />
      <path
        d={side === "left" ? "M12 3a6 6 0 0 0-6 6v1h6V3Z" : "M12 3a6 6 0 0 1 6 6v1h-6V3Z"}
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function Trackpad({ isController, cursor, onCursorChange }: TrackpadProps) {
  const lastTouchRef = useRef<{ x: number; y: number } | null>(null);
  const startTimeRef = useRef(0);
  const movedRef = useRef(false);
  const cursorRef = useRef<CursorPos>(cursor);
  const rafRef = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const kbInputRef = useRef<HTMLInputElement>(null);

  cursorRef.current = cursor;

  const cancelMoveRaf = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const stopScrollRepeat = () => {
    if (scrollTimerRef.current !== null) {
      window.clearInterval(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      cancelMoveRaf();
      stopScrollRepeat();
    };
  }, []);

  const startScrollRepeat = (deltaY: number) => {
    if (!isController) return;
    stopScrollRepeat();
    socket.emit("input:scroll", { deltaY });
    scrollTimerRef.current = window.setInterval(() => {
      socket.emit("input:scroll", { deltaY });
    }, SCROLL_REPEAT_MS);
  };

  const onPadStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isController) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    lastTouchRef.current = { x: e.clientX, y: e.clientY };
    startTimeRef.current = performance.now();
    movedRef.current = false;
  };

  const onPadMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isController || !lastTouchRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dx = e.clientX - lastTouchRef.current.x;
    const dy = e.clientY - lastTouchRef.current.y;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) movedRef.current = true;
    lastTouchRef.current = { x: e.clientX, y: e.clientY };

    const next: CursorPos = {
      nx: clamp01(cursorRef.current.nx + (dx / Math.max(1, rect.width)) * TRACKPAD_SENSITIVITY),
      ny: clamp01(cursorRef.current.ny + (dy / Math.max(1, rect.height)) * TRACKPAD_SENSITIVITY),
    };
    cursorRef.current = next;
    onCursorChange(next);

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        socket.volatile.emit("input:move", cursorRef.current);
      });
    }
  };

  const onPadEnd = () => {
    if (!isController) return;
    cancelMoveRaf();
    const elapsed = performance.now() - startTimeRef.current;
    const { nx, ny } = cursorRef.current;
    if (!movedRef.current && elapsed < 220) {
      socket.emit("input:click", { button: "left", action: "click", nx, ny });
    } else if (movedRef.current) {
      socket.emit("input:move", { nx, ny });
    }
    lastTouchRef.current = null;
  };

  const handleKeyboardChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    if (!text) return;
    if (isController) socket.emit("input:text", { text });
    e.target.value = "";
  };

  const handleKeyboardKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isController) return;
    if (e.key === "Backspace") {
      socket.emit("input:key", { vk: 0x08 });
    } else if (e.key === "Enter") {
      socket.emit("input:key", { vk: 0x0d });
    }
  };

  return (
    <aside className="flex min-h-0 flex-1 flex-col gap-2 p-2 md:hidden">
      <div className="flex min-h-0 flex-1 gap-2">
        <div
          onPointerDown={onPadStart}
          onPointerMove={onPadMove}
          onPointerUp={onPadEnd}
          onPointerCancel={onPadEnd}
          className="relative flex flex-1 touch-none select-none items-center justify-center rounded-lg border border-border bg-surface"
        >
          <Move className="h-6 w-6 text-muted/60" aria-hidden="true" />
          {!isController && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-surface/80 text-xs text-muted">
              Request control to use trackpad
            </div>
          )}
        </div>

        <div className="flex w-14 flex-col gap-1">
          <button
            type="button"
            disabled={!isController}
            aria-label="Scroll up"
            onPointerDown={() => startScrollRepeat(SCROLL_STEP)}
            onPointerUp={stopScrollRepeat}
            onPointerLeave={stopScrollRepeat}
            onPointerCancel={stopScrollRepeat}
            className="flex flex-1 items-center justify-center rounded-lg border border-border bg-surface text-ink hover:border-accent disabled:opacity-40"
          >
            <ChevronUp className="h-5 w-5" />
          </button>

          <button
            type="button"
            disabled={!isController}
            aria-label="Scroll down"
            onPointerDown={() => startScrollRepeat(-SCROLL_STEP)}
            onPointerUp={stopScrollRepeat}
            onPointerLeave={stopScrollRepeat}
            onPointerCancel={stopScrollRepeat}
            className="flex flex-1 items-center justify-center rounded-lg border border-border bg-surface text-ink hover:border-accent disabled:opacity-40"
          >
            <ChevronDown className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div className="grid h-12 shrink-0 grid-cols-4 gap-2">
        <button
          type="button"
          disabled={!isController}
          aria-label="Open keyboard"
          onClick={() => kbInputRef.current?.focus()}
          className="col-span-1 flex items-center justify-center rounded-lg bg-accent text-bg hover:opacity-90 disabled:opacity-40"
        >
          <Keyboard className="h-5 w-5" />
        </button>

        <button
          type="button"
          disabled={!isController}
          aria-label="Left click"
          onClick={() =>
            socket.emit("input:click", {
              button: "left",
              action: "click",
              nx: cursorRef.current.nx,
              ny: cursorRef.current.ny,
            })
          }
          className="col-span-2 flex items-center justify-center rounded-lg bg-accent text-bg hover:opacity-90 disabled:opacity-40"
        >
          <MouseButtonIcon side="left" />
        </button>

        <button
          type="button"
          disabled={!isController}
          aria-label="Right click"
          onClick={() =>
            socket.emit("input:click", {
              button: "right",
              action: "click",
              nx: cursorRef.current.nx,
              ny: cursorRef.current.ny,
            })
          }
          className="col-span-1 flex items-center justify-center rounded-lg border border-border bg-surface text-ink hover:border-accent disabled:opacity-40"
        >
          <MouseButtonIcon side="right" />
        </button>
      </div>

      <input
        ref={kbInputRef}
        type="text"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        onChange={handleKeyboardChange}
        onKeyDown={handleKeyboardKeyDown}
        aria-label="Mobile keyboard input"
        className="pointer-events-none fixed top-0 left-0 h-px w-px opacity-0"
      />
    </aside>
  );
}
