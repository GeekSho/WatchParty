import { useEffect, useRef, useState } from "react";
import { Check, Copy, Mail, MessageCircle, Send, Share2, X } from "lucide-react";

interface InviteFriendsModalProps {
  roomName: string;
  inviteCode: string;
  onClose: () => void;
}

interface ShareChannel {
  label: string;
  href: string;
  icon: typeof MessageCircle;
}

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  return ok;
}

function buildShareChannels(roomName: string, inviteUrl: string): ShareChannel[] {
  const text = `Join my watch room "${roomName}" on Flero!`;
  const encodedUrl = encodeURIComponent(inviteUrl);
  const encodedText = encodeURIComponent(text);

  return [
    {
      label: "WhatsApp",
      href: `https://wa.me/?text=${encodeURIComponent(`${text} ${inviteUrl}`)}`,
      icon: MessageCircle,
    },
    {
      label: "Facebook",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
      icon: Share2,
    },
    {
      label: "X / Twitter",
      href: `https://twitter.com/intent/tweet?text=${encodedText}&url=${encodedUrl}`,
      icon: Share2,
    },
    {
      label: "Telegram",
      href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedText}`,
      icon: Send,
    },
    {
      label: "Email",
      href: `mailto:?subject=${encodeURIComponent(`Join ${roomName} on Flero`)}&body=${encodeURIComponent(`${text}\n\n${inviteUrl}`)}`,
      icon: Mail,
    },
  ];
}

export function InviteFriendsModal({ roomName, inviteCode, onClose }: InviteFriendsModalProps) {
  const backdropDownRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);

  const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(inviteCode)}`;
  const channels = buildShareChannels(roomName, inviteUrl);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, [onClose]);

  const handleCopy = async () => {
    if (!(await copyText(inviteUrl))) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropDownRef.current && e.target === e.currentTarget) onClose();
        backdropDownRef.current = false;
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-border-hairline bg-bg-surface p-6 text-text-primary shadow-2xl flero-form-in">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-champagne">
              INVITE FRIENDS
            </p>
            <h2 className="mt-1 truncate text-lg font-semibold tracking-[-0.02em]">{roomName}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="invite-share-url"
            className="block font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary"
          >
            Share Link
          </label>
          <div className="flex items-center gap-2">
            <input
              id="invite-share-url"
              type="text"
              readOnly
              value={inviteUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-xl border border-border-hairline bg-bg-base px-3 font-mono text-xs text-text-primary outline-none focus:border-champagne/50"
            />
            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-all duration-150 active:scale-[0.98] cursor-pointer ${
                copied
                  ? "border-champagne/60 bg-champagne/15 text-champagne"
                  : "border-transparent bg-alabaster text-bg-base hover:bg-alabaster-hover"
              }`}
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? "Copied" : "Copy Link"}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">
            Share Via
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {channels.map((channel) => {
              const Icon = channel.icon;
              return (
                <a
                  key={channel.label}
                  href={channel.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border-hairline bg-bg-base px-3 text-xs font-medium text-text-primary transition-colors hover:border-champagne/50 hover:bg-bg-elevated"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-text-secondary" />
                  <span className="truncate">{channel.label}</span>
                </a>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
