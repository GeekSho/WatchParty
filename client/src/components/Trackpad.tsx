import { useEffect, useRef, type ChangeEvent, type KeyboardEvent, type PointerEvent } from "react";
import { ChevronDown, ChevronUp, Keyboard, Move } from "lucide-react";
import type { MouseButton, RemoteInputEvent } from "../lib/extensionBridge";

interface CursorPos {
  nx: number;
  ny: number;
}

interface TrackpadProps {
  isController: boolean;
  cursor: CursorPos;
  onCursorChange: (next: CursorPos) => void;
  sendInput: (input: RemoteInputEvent) => void;
}

const SCROLL_STEP = 120;
const SCROLL_REPEAT_MS = 90;
const TRACKPAD_SENSITIVITY = 0.85;
const TAP_MAX_MS = 220;

const SPECIAL_KEYS: Record<string, { code: string; keyCode: number; text?: string }> = {
  Backspace: { code: "Backspace", keyCode: 8 },
  Enter: { code: "Enter", keyCode: 13, text: "\r" },
};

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

export function Trackpad({ isController, cursor, onCursorChange, sendInput }: TrackpadProps) {
  const lastTouchRef = useRef<{ x: number; y: number } | null>(null);
  const startTimeRef = useRef(0);
  const movedRef = useRef(false);
  const cursorRef = useRef<CursorPos>(cursor);
  const rafRef = useRef<number | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const kbInputRef = useRef<HTMLInputElement>(null);

  cursorRef.current = cursor;

  const cancelMoveRaf = () => {
    if (rafRef.current === null) return;
    window.cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
  };

  const stopScrollRepeat = () => {
    if (scrollTimerRef.current === null) return;
    window.clearInterval(scrollTimerRef.current);
    scrollTimerRef.current = null;
  };

  useEffect(() => {
    return () => {
      cancelMoveRaf();
      stopScrollRepeat();
    };
  }, []);

  const emitClick = (button: MouseButton) => {
    if (!isController) return;
    const { nx, ny } = cursorRef.current;
    sendInput({ kind: "move", nx, ny });
    sendInput({ kind: "down", nx, ny, button, clickCount: 1 });
    sendInput({ kind: "up", nx, ny, button, clickCount: 1 });
  };

  const emitWheel = (deltaY: number) => {
    const { nx, ny } = cursorRef.current;
    sendInput({ kind: "wheel", nx, ny, deltaX: 0, deltaY });
  };

  const startScrollRepeat = (deltaY: number) => {
    if (!isController) return;
    stopScrollRepeat();
    emitWheel(deltaY);
    scrollTimerRef.current = window.setInterval(() => emitWheel(deltaY), SCROLL_REPEAT_MS);
  };

  const onPadStart = (e: PointerEvent<HTMLDivElement>) => {
    if (!isController) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    lastTouchRef.current = { x: e.clientX, y: e.clientY };
    startTimeRef.current = performance.now();
    movedRef.current = false;
  };

  const onPadMove = (e: PointerEvent<HTMLDivElement>) => {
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

    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      sendInput({ kind: "move", nx: cursorRef.current.nx, ny: cursorRef.current.ny });
    });
  };

  const onPadEnd = () => {
    if (!isController) return;
    cancelMoveRaf();
    const elapsed = performance.now() - startTimeRef.current;
    if (!movedRef.current && elapsed < TAP_MAX_MS) {
      emitClick("left");
    } else if (movedRef.current) {
      sendInput({ kind: "move", nx: cursorRef.current.nx, ny: cursorRef.current.ny });
    }
    lastTouchRef.current = null;
  };

  const handleKeyboardChange = (e: ChangeEvent<HTMLInputElement>) => {
    const text = e.target.value;
    e.target.value = "";
    if (!isController || !text) return;
    sendInput({ kind: "text", text });
  };

  const handleKeyboardKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!isController) return;
    const meta = SPECIAL_KEYS[e.key];
    if (!meta) return;
    e.preventDefault();
    sendInput({ kind: "keydown", key: e.key, code: meta.code, keyCode: meta.keyCode, text: meta.text });
    sendInput({ kind: "keyup", key: e.key, code: meta.code, keyCode: meta.keyCode });
  };

  return (
    <aside className="flex min-h-0 flex-1 flex-col gap-2 bg-[#0A0A0B] p-2 lg:hidden">
      <div className="flex min-h-0 flex-1 gap-2">
        <div
          onPointerDown={onPadStart}
          onPointerMove={onPadMove}
          onPointerUp={onPadEnd}
          onPointerCancel={onPadEnd}
          className="relative flex flex-1 touch-none select-none items-center justify-center rounded-lg border border-border-hairline bg-[#111110]"
        >
          <Move className="h-6 w-6 text-text-muted/60" aria-hidden="true" />
          {!isController && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-[#111110]/90 text-xs text-text-muted">
              Request control to use trackpad
            </div>
          )}
        </div>

        <div className="flex w-14 flex-col gap-1">
          <button
            type="button"
            disabled={!isController}
            aria-label="Scroll up"
            onPointerDown={() => startScrollRepeat(-SCROLL_STEP)}
            onPointerUp={stopScrollRepeat}
            onPointerLeave={stopScrollRepeat}
            onPointerCancel={stopScrollRepeat}
            className="flex flex-1 items-center justify-center rounded-lg border border-border-hairline bg-[#111110] text-text-primary hover:border-[#FF4F1F] disabled:opacity-40"
          >
            <ChevronUp className="h-5 w-5" />
          </button>

          <button
            type="button"
            disabled={!isController}
            aria-label="Scroll down"
            onPointerDown={() => startScrollRepeat(SCROLL_STEP)}
            onPointerUp={stopScrollRepeat}
            onPointerLeave={stopScrollRepeat}
            onPointerCancel={stopScrollRepeat}
            className="flex flex-1 items-center justify-center rounded-lg border border-border-hairline bg-[#111110] text-text-primary hover:border-[#FF4F1F] disabled:opacity-40"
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
          className="col-span-1 flex items-center justify-center rounded-lg bg-[#FF4F1F] text-[#0A0A0B] hover:opacity-90 disabled:opacity-40"
        >
          <Keyboard className="h-5 w-5" />
        </button>

        <button
          type="button"
          disabled={!isController}
          aria-label="Left click"
          onClick={() => emitClick("left")}
          className="col-span-2 flex items-center justify-center rounded-lg bg-[#FF4F1F] text-[#0A0A0B] hover:opacity-90 disabled:opacity-40"
        >
          <MouseButtonIcon side="left" />
        </button>

        <button
          type="button"
          disabled={!isController}
          aria-label="Right click"
          onClick={() => emitClick("right")}
          className="col-span-1 flex items-center justify-center rounded-lg border border-border-hairline bg-[#111110] text-text-primary hover:border-[#FF4F1F] disabled:opacity-40"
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
