import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Upload, X } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Profile } from "../types";

const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

interface ProfileSettingsModalProps {
  userId: string;
  email: string;
  profile: Profile | null;
  onSaved: (profile: Profile) => void;
  onClose: () => void;
}

function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function ProfileSettingsModal({
  userId,
  email,
  profile,
  onSaved,
  onClose,
}: ProfileSettingsModalProps) {
  const backdropDownRef = useRef(false);
  const [username, setUsername] = useState(profile?.username ?? "");
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const initial = (username.trim() || email || "?").charAt(0).toUpperCase();

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_AVATAR_BYTES) {
      setError("Avatar must be 2 MB or smaller.");
      return;
    }

    setUploading(true);
    setError(null);
    const path = `avatars/${userId}/${Date.now()}-${safeFileName(file.name)}`;
    const { error: uploadError } = await supabase.storage.from("media").upload(path, file);
    if (uploadError) {
      setError(uploadError.message);
      setUploading(false);
      return;
    }

    const { data } = supabase.storage.from("media").getPublicUrl(path);
    setAvatarUrl(data.publicUrl);
    setUploading(false);
  };

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const nextUsername = username.trim() || null;
    const { error: upsertError } = await supabase.from("profiles").upsert({
      id: userId,
      email,
      username: nextUsername,
      avatar_url: avatarUrl,
      updated_at: new Date().toISOString(),
    });

    setSaving(false);
    if (upsertError) {
      setError(upsertError.message);
      return;
    }

    onSaved({ id: userId, email, username: nextUsername, avatar_url: avatarUrl });
    onClose();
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        className="w-full max-w-sm space-y-4 rounded-lg border border-border bg-surface p-4 text-ink shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Profile Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-3">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt="Avatar preview"
              className="h-14 w-14 shrink-0 rounded-full border border-border object-cover"
            />
          ) : (
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-border bg-bg text-lg font-semibold text-accent">
              {initial}
            </div>
          )}

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border bg-bg px-3 py-1.5 text-xs text-ink transition-colors hover:border-accent">
            <Upload className="h-3.5 w-3.5" />
            <span>{uploading ? "Uploading..." : "Upload Avatar"}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              disabled={uploading}
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs text-muted">Username</span>
          <input
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder={email.split("@")[0] || "Username"}
            className="w-full rounded border border-border bg-bg px-3 py-2 text-sm text-ink placeholder:text-muted outline-none focus:border-accent"
          />
        </label>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-border bg-bg px-3 py-1.5 text-xs text-muted transition-colors hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || uploading}
            className="rounded bg-accent px-3.5 py-1.5 text-xs font-medium text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
