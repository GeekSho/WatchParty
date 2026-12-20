import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Image as ImageIcon, Trash2, Upload, X } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Room } from "../types";

const MAX_COVER_BYTES = 3 * 1024 * 1024;

interface RoomSettingsModalProps {
  room: Room;
  canEditCover: boolean;
  onUpdated: (room: Room) => void;
  onClose: () => void;
}

function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function RoomSettingsModal({
  room,
  canEditCover,
  onUpdated,
  onClose,
}: RoomSettingsModalProps) {
  const backdropDownRef = useRef(false);
  const [name, setName] = useState(room.name);
  const [coverUrl, setCoverUrl] = useState<string | null>(room.cover_url);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCoverChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_COVER_BYTES) {
      setError("Cover image must be 3 MB or smaller.");
      return;
    }

    setUploading(true);
    setError(null);
    const path = `rooms/${room.id}/${Date.now()}-${safeFileName(file.name)}`;
    const { error: uploadError } = await supabase.storage.from("media").upload(path, file);
    if (uploadError) {
      setError(uploadError.message);
      setUploading(false);
      return;
    }

    const { data } = supabase.storage.from("media").getPublicUrl(path);
    setCoverUrl(data.publicUrl);
    setUploading(false);
  };

  const handleSave = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Room name cannot be empty.");
      return;
    }

    setSaving(true);
    setError(null);
    const updates = canEditCover ? { name: trimmed, cover_url: coverUrl } : { name: trimmed };
    const { data, error: updateError } = await supabase
      .from("rooms")
      .update(updates)
      .eq("id", room.id)
      .select("*")
      .single();

    setSaving(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }

    onUpdated(data as Room);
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
          <h2 className="text-sm font-semibold">Room Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="block space-y-1">
          <span className="text-xs text-muted">Room Name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded border border-border bg-bg px-3 py-2 text-sm text-ink outline-none focus:border-accent"
          />
        </label>

        {canEditCover && (
          <div className="space-y-2">
            <span className="text-xs text-muted">Room Cover</span>
            <div className="relative aspect-video w-full overflow-hidden rounded border border-border bg-bg">
              {coverUrl ? (
                <img src={coverUrl} alt="Room cover" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-surface to-bg text-muted">
                  <ImageIcon className="h-6 w-6" />
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-border bg-bg px-3 py-1.5 text-xs text-ink transition-colors hover:border-accent">
                <Upload className="h-3.5 w-3.5" />
                <span>{uploading ? "Uploading..." : "Upload Cover"}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploading}
                  onChange={(e) => void handleCoverChange(e)}
                  className="hidden"
                />
              </label>

              {coverUrl && (
                <button
                  type="button"
                  onClick={() => setCoverUrl(null)}
                  className="inline-flex items-center gap-1 rounded border border-border bg-bg px-2.5 py-1.5 text-xs text-muted transition-colors hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>
        )}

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
            disabled={saving || uploading || !name.trim()}
            className="rounded bg-accent px-3.5 py-1.5 text-xs font-medium text-bg transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}
