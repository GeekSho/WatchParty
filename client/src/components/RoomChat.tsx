import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SendHorizontal, Smile, UserPlus } from "lucide-react";
import { socket } from "../lib/socket";
import { supabase } from "../lib/supabase";
import type { ChatMessage, Profile, Role } from "../types";

export interface SystemLogEntry {
  id: string;
  text: string;
  createdAt: string;
}

interface RoomChatProps {
  roomId: string;
  senderEmail: string;
  role: Role;
  profiles: Record<string, Profile>;
  activeCount: number;
  typingNames: string[];
  systemLogs?: SystemLogEntry[];
  onOpenInvite?: () => void;
}

const TYPING_STOP_MS = 2000;
const TYPING_THROTTLE_MS = 1200;
const QUICK_EMOJIS = ["😀", "😂", "😍", "🥳", "😭", "😮", "🔥", "👏", "❤️", "🍿", "🎬", "👍"];

function resolveProfile(profiles: Record<string, Profile>, sender: string): Profile | undefined {
  if (profiles[sender]) return profiles[sender];
  return Object.values(profiles).find(
    (p) => p.username === sender || p.email?.split("@")[0] === sender,
  );
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatTypingLabel(names: string[]): string {
  if (names.length === 1) return `${names[0]} is typing`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing`;
  return `${names.length} people are typing`;
}

function renderMessageBody(message: ChatMessage) {
  if (message.type === "gif") {
    return <img src={message.content} alt="GIF" loading="lazy" className="max-h-44 rounded-lg object-contain mt-1" />;
  }
  if (message.type === "sticker") {
    return <img src={message.content} alt="Sticker" loading="lazy" className="h-24 w-24 object-contain mt-1" />;
  }
  return <p className="text-sm text-text-primary leading-relaxed mt-0.5 whitespace-pre-wrap break-words">{message.content}</p>;
}

type TimelineItem =
  | { kind: "message"; id: string; ts: number; data: ChatMessage }
  | { kind: "system"; id: string; ts: number; text: string };

export function RoomChat({
  roomId,
  senderEmail,
  role,
  profiles,
  activeCount,
  typingNames,
  systemLogs = [],
  onOpenInvite,
}: RoomChatProps) {
  const sender = senderEmail.split("@")[0] || "user";
  const selfProfile = resolveProfile(profiles, sender);
  const displayNameSelf = selfProfile?.username?.trim() || sender;

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const didInitialScrollRef = useRef(false);
  const isTypingRef = useRef(false);
  const lastTypingSentRef = useRef(0);
  const stopTimerRef = useRef<number | null>(null);

  const emitTypingStop = useCallback(() => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (!isTypingRef.current) return;
    isTypingRef.current = false;
    lastTypingSentRef.current = 0;
    if (socket.connected) socket.emit("typing:stop", { roomId });
  }, [roomId]);

  const notifyTyping = useCallback(
    (nextValue: string) => {
      if (!nextValue.trim()) {
        emitTypingStop();
        return;
      }
      if (stopTimerRef.current !== null) window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = window.setTimeout(emitTypingStop, TYPING_STOP_MS);
      const now = Date.now();
      if (socket.connected && (!isTypingRef.current || now - lastTypingSentRef.current >= TYPING_THROTTLE_MS)) {
        isTypingRef.current = true;
        lastTypingSentRef.current = now;
        socket.emit("typing:start", { roomId, name: displayNameSelf });
      }
    },
    [roomId, displayNameSelf, emitTypingStop],
  );

  useEffect(() => () => emitTypingStop(), [emitTypingStop]);

  useEffect(() => {
    if (!emojiOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!emojiRef.current?.contains(e.target as Node)) setEmojiOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEmojiOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [emojiOpen]);

  useEffect(() => {
    let active = true;
    didInitialScrollRef.current = false;
    isNearBottomRef.current = true;

    void (async () => {
      const { data } = await supabase
        .from("messages")
        .select("*")
        .eq("room_id", roomId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (active && data) setMessages((data as ChatMessage[]).reverse());
    })();

    const channelId = Math.random().toString(36).slice(2, 9);
    const channel = supabase
      .channel(`messages-${roomId}-${channelId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `room_id=eq.${roomId}` },
        (payload) => {
          const incoming = payload.new as ChatMessage;
          setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
        },
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [roomId]);

  const timeline = useMemo<TimelineItem[]>(() => {
    const items: TimelineItem[] = [
      ...messages.map((m) => ({ kind: "message" as const, id: m.id, ts: Date.parse(m.created_at) || 0, data: m })),
      ...systemLogs.map((s) => ({ kind: "system" as const, id: s.id, ts: Date.parse(s.createdAt) || 0, text: s.text })),
    ];
    return items.sort((a, b) => a.ts - b.ts);
  }, [messages, systemLogs]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || timeline.length === 0) return;
    if (!didInitialScrollRef.current) {
      el.scrollTop = el.scrollHeight;
      didInitialScrollRef.current = true;
      return;
    }
    if (isNearBottomRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [timeline.length, typingNames.length]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    emitTypingStop();
    setSending(true);
    await Promise.all([
      supabase.from("messages").insert({ room_id: roomId, sender, role, type: "text", content: trimmed }),
      supabase.from("rooms").update({ last_active_at: new Date().toISOString() }).eq("id", roomId),
    ]);
    setSending(false);
  };

  const handlePickEmoji = (emoji: string) => {
    const next = `${text}${emoji}`;
    setText(next);
    notifyTyping(next);
    setEmojiOpen(false);
    inputRef.current?.focus();
  };

  return (
    <aside className="flex flex-col flex-1 min-h-0 h-full bg-bg-surface/60 lg:border-l border-border-hairline overflow-hidden">
      <div className="px-5 py-4 border-b border-border-hairline shrink-0 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold text-text-primary tracking-[-0.01em]">Room Chat</h2>
          <p className="text-xs text-text-muted mt-0.5">{activeCount} active</p>
        </div>
        {onOpenInvite && (
          <button
            type="button"
            onClick={onOpenInvite}
            className="h-8 shrink-0 px-3 rounded-lg border border-border-hairline bg-bg-base hover:border-champagne/50 hover:bg-bg-elevated text-xs font-medium text-text-primary inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5 text-champagne" />
            <span>Invite Friends</span>
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4"
      >
        {timeline.map((item) => {
          if (item.kind === "system") {
            return (
              <p key={item.id} className="pl-11 text-xs italic text-text-muted flero-msg-in">
                {item.text}
              </p>
            );
          }
          const profile = resolveProfile(profiles, item.data.sender);
          const name = profile?.username || item.data.sender;
          return (
            <div key={item.id} className="flex items-start gap-3 flero-msg-in">
              <div className="w-8 h-8 rounded-lg bg-bg-elevated border border-border-hairline overflow-hidden shrink-0 flex items-center justify-center text-xs font-semibold text-text-secondary">
                {profile?.avatar_url ? (
                  <img src={profile.avatar_url} alt={name} className="w-full h-full object-cover" />
                ) : (
                  name.charAt(0).toUpperCase() || "?"
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-text-muted flex items-center gap-1.5">
                  <span className="font-mono">{formatTime(item.data.created_at)}</span>
                  <span>·</span>
                  <span className="truncate">{name}</span>
                </div>
                {renderMessageBody(item.data)}
              </div>
            </div>
          );
        })}

        {timeline.length === 0 && (
          <p className="py-10 text-center text-xs text-text-muted">No messages yet</p>
        )}
      </div>

      {typingNames.length > 0 && (
        <div className="px-5 py-1.5 text-xs text-text-muted flex items-center gap-2 shrink-0 flero-msg-in">
          <span className="flex items-center gap-1" aria-hidden="true">
            <span className="w-1.5 h-1.5 rounded-full bg-champagne/80 flero-typing-dot" style={{ animationDelay: "0ms" }} />
            <span className="w-1.5 h-1.5 rounded-full bg-champagne/80 flero-typing-dot" style={{ animationDelay: "160ms" }} />
            <span className="w-1.5 h-1.5 rounded-full bg-champagne/80 flero-typing-dot" style={{ animationDelay: "320ms" }} />
          </span>
          <span className="truncate">{formatTypingLabel(typingNames)}</span>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="p-4 border-t border-border-hairline shrink-0">
        <div ref={emojiRef} className="relative flex items-center gap-2 px-3 py-2 rounded-xl bg-bg-base/80 border border-border-hairline focus-within:border-border-strong transition-colors duration-150">
          {emojiOpen && (
            <div className="absolute bottom-full left-0 mb-2 grid grid-cols-6 gap-1 rounded-xl border border-border-hairline bg-bg-elevated p-2 shadow-2xl flero-form-in z-20">
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handlePickEmoji(emoji)}
                  className="w-8 h-8 rounded-lg hover:bg-bg-surface flex items-center justify-center text-base transition-colors cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setEmojiOpen((prev) => !prev)}
            aria-label="Insert emoji"
            aria-expanded={emojiOpen}
            className="text-text-muted hover:text-text-primary transition-colors cursor-pointer shrink-0"
          >
            <Smile className="w-[18px] h-[18px]" />
          </button>

          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              notifyTyping(e.target.value);
            }}
            placeholder="Message..."
            className="flex-1 min-w-0 bg-transparent text-sm text-text-primary placeholder:text-text-muted focus:outline-none"
          />

          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label="Send message"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-bg-elevated disabled:opacity-35 transition-all duration-150 active:scale-90 cursor-pointer shrink-0 group"
          >
            <SendHorizontal className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
          </button>
        </div>
      </form>
    </aside>
  );
}
