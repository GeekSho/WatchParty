import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type RefObject } from "react";
import { Camera, Upload, X } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Profile, Role } from "../types";

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const AVATAR_ACCEPT = "image/png,image/jpeg,image/webp";

interface ProfileSettingsModalProps {
  isOpen: boolean;
  anchorRef: RefObject<HTMLDivElement | null>;
  userId: string;
  email: string;
  profile: Profile | null;
  onSaved: (profile: Profile) => void;
  onClose: () => void;
}

function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function resolveRole(email: string): Role {
  const saved = localStorage.getItem("wp:role");
  if (saved === "host" || saved === "guest") return saved;
  return import.meta.env.VITE_HOST_EMAIL && email === import.meta.env.VITE_HOST_EMAIL
    ? "host"
    : "guest";
}

export function ProfileSettingsModal({
  isOpen,
  anchorRef,
  userId,
  email,
  profile,
  onSaved,
  onClose,
}: ProfileSettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  const [username, setUsername] = useState(profile?.username ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const revokePreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => revokePreview();
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    revokePreview();
    setUsername(profile?.username ?? "");
    setAvatarUrl(profile?.avatar_url ?? null);
    setPendingFile(null);
    setPreviewUrl(null);
    setError(null);
  }, [isOpen, profile]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [isOpen, anchorRef, onClose]);

  const roleLabel = resolveRole(email) === "host" ? "Host" : "Guest";
  const initial = (username.trim() || email || "?").charAt(0).toUpperCase();
  const displayAvatar = previewUrl ?? avatarUrl;
  const hasAvatar = Boolean(displayAvatar);

  const openFilePicker = () => fileInputRef.current?.click();

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      setError("Avatar must be 2MB or smaller.");
      return;
    }

    revokePreview();
    const nextPreview = URL.createObjectURL(file);
    previewUrlRef.current = nextPreview;
    setPendingFile(file);
    setPreviewUrl(nextPreview);
    setError(null);
  };

  const handleRemoveAvatar = () => {
    revokePreview();
    setPendingFile(null);
    setPreviewUrl(null);
    setAvatarUrl(null);
    setError(null);
  };

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    let nextAvatarUrl = avatarUrl;
    if (pendingFile) {
      const path = `avatars/${userId}/${Date.now()}-${safeFileName(pendingFile.name)}`;
      const { error: uploadError } = await supabase.storage.from("media").upload(path, pendingFile);
      if (uploadError) {
        setError(uploadError.message);
        setSaving(false);
        return;
      }
      nextAvatarUrl = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
    }

    const nextUsername = username.trim() || null;
    const { error: upsertError } = await supabase.from("profiles").upsert({
      id: userId,
      email,
      username: nextUsername,
      avatar_url: nextAvatarUrl,
      updated_at: new Date().toISOString(),
    });

    setSaving(false);
    if (upsertError) {
      setError(upsertError.message);
      return;
    }

    onSaved({ id: userId, email, username: nextUsername, avatar_url: nextAvatarUrl });
    onClose();
  };

  return (
    <div
      aria-hidden={!isOpen}
      className={`absolute right-0 top-full mt-3 z-50 w-[380px] sm:w-[400px] max-w-[calc(100vw-2rem)] overflow-visible origin-[calc(100%-16px)_0%] motion-reduce:transition-none ${
        isOpen
          ? "opacity-100 scale-100 translate-y-0 pointer-events-auto transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
          : "opacity-0 scale-90 -translate-y-2 pointer-events-none transition-all duration-150 ease-in"
      }`}
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        role="dialog"
        aria-modal="false"
        aria-labelledby="profile-settings-title"
        className="relative w-full rounded-2xl bg-bg-surface border border-border-hairline shadow-[0_24px_60px_rgba(0,0,0,0.65)] overflow-hidden"
      >
        <div className="px-6 py-5 border-b border-border-hairline flex items-center justify-between">
          <h2
            id="profile-settings-title"
            className="text-xl font-semibold tracking-[-0.02em] text-text-primary"
          >
            Profile Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <div className="px-6 py-6 space-y-6">
          <div className="flex items-center gap-5">
            <div className="relative shrink-0">
              <div className="w-[76px] h-[76px] rounded-full bg-bg-elevated border border-border-strong overflow-hidden flex items-center justify-center text-2xl font-semibold text-text-primary">
                {displayAvatar ? (
                  <img
                    src={displayAvatar}
                    alt="Avatar preview"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  initial
                )}
              </div>
              <button
                type="button"
                onClick={openFilePicker}
                aria-label="Change avatar"
                className="absolute -bottom-0.5 -right-0.5 w-7 h-7 rounded-full bg-bg-elevated border border-border-strong flex items-center justify-center text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
            </div>

            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={openFilePicker}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-lg border border-border-strong bg-bg-elevated/60 hover:bg-bg-elevated px-3.5 py-2 text-sm font-medium text-text-primary transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-text-secondary" strokeWidth={1.75} aria-hidden="true" />
                  <span>Upload New</span>
                </button>
                {hasAvatar && (
                  <button
                    type="button"
                    onClick={handleRemoveAvatar}
                    disabled={saving}
                    className="text-sm font-medium text-text-secondary hover:text-text-primary transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Remove
                  </button>
                )}
              </div>
              <p className="text-xs leading-relaxed text-text-muted">
                Square image, up to 400×400px
                <br />
                (Max 2MB)
              </p>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept={AVATAR_ACCEPT}
              disabled={saving}
              onChange={handleFileChange}
              className="hidden"
            />
          </div>

          <div className="space-y-4">
            <label className="block space-y-2">
              <span className="block text-[11px] font-mono font-medium tracking-[0.14em] uppercase text-text-secondary">
                Username
              </span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={email.split("@")[0] || "Username"}
                className="w-full h-11 rounded-xl bg-bg-base border border-border-hairline px-3.5 text-sm text-text-primary placeholder:text-text-muted outline-none focus:border-border-strong transition-colors"
              />
            </label>

            <span className="inline-flex items-center rounded-full bg-bg-elevated border border-border-hairline px-3.5 py-1.5 text-xs text-text-secondary">
              Role: {roleLabel} · Private Session
            </span>
          </div>

          {error && <p className="text-xs text-live">{error}</p>}
        </div>

        <div className="px-6 py-4 border-t border-border-hairline flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="h-10 px-4 rounded-xl bg-bg-surface border border-border-hairline hover:border-border-strong hover:bg-bg-elevated text-sm font-medium text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-10 px-5 rounded-xl bg-alabaster hover:bg-alabaster-hover text-bg-base text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
