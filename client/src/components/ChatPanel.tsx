import { useEffect, useRef, useState, type FormEvent } from "react";
import { Send, Smile } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { ChatMessage, Profile, Role } from "../types";
import { MediaPicker } from "./MediaPicker";

interface ChatPanelProps {
  roomId: string;
  senderEmail: string;
  role: Role;
  profiles: Record<string, Profile>;
}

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

function renderMessageBody(message: ChatMessage) {
  if (message.type === "gif") {
    return (
      <img
        src={message.content}
        alt="GIF"
        loading="lazy"
        className="max-h-44 rounded object-contain"
      />
    );
  }
  if (message.type === "sticker") {
    return (
      <img
        src={message.content}
        alt="Sticker"
        loading="lazy"
        className="h-24 w-24 object-contain"
      />
    );
  }
  return <p className="whitespace-pre-wrap break-words text-xs text-ink">{message.content}</p>;
}

export function ChatPanel({ roomId, senderEmail, role, profiles }: ChatPanelProps) {
  const sender = senderEmail.split("@")[0] || "user";
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevCountRef = useRef(0);
  const channelIdRef = useRef<string>("");
  if (!channelIdRef.current) {
    channelIdRef.current = `${Math.random().toString(36).slice(2, 9)}`;
  }

  useEffect(() => {
    let active = true;
    prevCountRef.current = 0;

    const loadMessages = async () => {
      const { data } = await supabase
        .from("messages")
        .select("*")
        .eq("room_id", roomId)
        .order("created_at", { ascending: false })
        .limit(100);

      if (!active || !data) return;
      setMessages((data as ChatMessage[]).reverse());
    };

    void loadMessages();

    const channel = supabase
      .channel(`messages-${roomId}-${channelIdRef.current}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const incoming = payload.new as ChatMessage;
          setMessages((prev) =>
            prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming],
          );
        },
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [roomId]);

  useEffect(() => {
    if (messages.length <= prevCountRef.current) return;
    prevCountRef.current = messages.length;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const sendMessage = async (type: ChatMessage["type"], content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return;

    setSending(true);
    await Promise.all([
      supabase.from("messages").insert({
        room_id: roomId,
        sender,
        role,
        type,
        content: trimmed,
      }),
      supabase
        .from("rooms")
        .update({ last_active_at: new Date().toISOString() })
        .eq("id", roomId),
    ]);
    setSending(false);
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const draft = text;
    if (!draft.trim()) return;
    setText("");
    void sendMessage("text", draft);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-bg text-ink">
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
        {messages.map((message) => {
          const isOwn = message.sender === sender;
          const isSticker = message.type === "sticker";
          const senderProfile = resolveProfile(profiles, message.sender);
          const displayName = senderProfile?.username || message.sender;
          const avatarUrl = senderProfile?.avatar_url;
          const bubbleClass = isOwn
            ? "border border-accent/30 bg-accent/15"
            : "border border-border bg-surface";

          return (
            <div
              key={message.id}
              className={`flex items-end gap-2 ${isOwn ? "flex-row-reverse" : "flex-row"}`}
            >
              {avatarUrl && (
                <img
                  src={avatarUrl}
                  alt={displayName}
                  className="h-6 w-6 shrink-0 rounded-full border border-border object-cover"
                />
              )}
              <div className={`flex min-w-0 flex-1 flex-col gap-0.5 ${isOwn ? "items-end" : "items-start"}`}>
                <div className="flex items-center gap-1.5 px-1 text-[10px] text-muted">
                  <span>{displayName}</span>
                  <span>{formatTime(message.created_at)}</span>
                </div>
                <div
                  className={
                    isSticker
                      ? "max-w-[85%]"
                      : `max-w-[85%] rounded-lg px-2.5 py-1.5 ${bubbleClass}`
                  }
                >
                  {renderMessageBody(message)}
                </div>
              </div>
            </div>
          );
        })}

        {messages.length === 0 && (
          <p className="py-8 text-center text-xs text-muted">No messages yet</p>
        )}
      </div>

      {pickerOpen && (
        <MediaPicker
          onSelect={(type, url) => void sendMessage(type, url)}
          onClose={() => setPickerOpen(false)}
        />
      )}

      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-1.5 border-t border-border bg-surface p-2"
      >
        <button
          type="button"
          onClick={() => setPickerOpen((prev) => !prev)}
          aria-label="Toggle media picker"
          className={`rounded border p-2 transition-colors ${
            pickerOpen
              ? "border-accent bg-bg text-accent"
              : "border-border bg-bg text-muted hover:text-ink"
          }`}
        >
          <Smile className="h-4 w-4" />
        </button>

        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Message..."
          className="min-w-0 flex-1 rounded border border-border bg-bg px-2.5 py-1.5 text-xs text-ink placeholder:text-muted outline-none focus:border-accent"
        />

        <button
          type="submit"
          disabled={sending || !text.trim()}
          aria-label="Send message"
          className="rounded bg-accent p-2 text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
