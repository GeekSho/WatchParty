import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Image as ImageIcon, Trash2, Upload, X } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Room } from "../types";

const MAX_COVER_BYTES = 3 * 1024 * 1024;

interface CreateRoomModalProps {
  userId: string;
  onCreated: (room: Room) => void;
  onClose: () => void;
}

function safeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function CreateRoomModal({ userId, onCreated, onClose }: CreateRoomModalProps) {
  const backdropDownRef = useRef(false);
  const [name, setName] = useState("");
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!coverFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(coverFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [coverFile]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_COVER_BYTES) {
      setError("Cover image must be 3 MB or smaller.");
      return;
    }
    setError(null);
    setCoverFile(file);
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Room name cannot be empty.");
      return;
    }

    setSubmitting(true);
    setError(null);

    const { data: created, error: insertError } = await supabase
      .from("rooms")
      .insert({ name: trimmed, created_by: userId })
      .select("*")
      .single();

    if (insertError || !created) {
      setError(insertError?.message ?? "Failed to create room.");
      setSubmitting(false);
      return;
    }

    let finalRoom = created as Room;
    if (coverFile) {
      const path = `rooms/${finalRoom.id}/${Date.now()}-${safeFileName(coverFile.name)}`;
      const { error: uploadError } = await supabase.storage.from("media").upload(path, coverFile);
      if (!uploadError) {
        const { data: urlData } = supabase.storage.from("media").getPublicUrl(path);
        const { data: updated } = await supabase
          .from("rooms")
          .update({ cover_url: urlData.publicUrl })
          .eq("id", finalRoom.id)
          .select("*")
          .single();
        if (updated) finalRoom = updated as Room;
      }
    }

    setSubmitting(false);
    onCreated(finalRoom);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-md space-y-5 rounded-2xl border border-border-hairline bg-bg-surface p-6 text-text-primary shadow-2xl flero-form-in"
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-champagne">
              NEW ROOM
            </p>
            <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em]">Create Watch Room</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="block space-y-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">
            Room Name
          </span>
          <input
            type="text"
            required
            autoFocus
            maxLength={64}
            placeholder="Friday Night Screening"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-11 w-full rounded-xl border border-border-hairline bg-bg-base px-3.5 text-sm text-text-primary placeholder:text-text-muted outline-none transition-colors focus:border-champagne/50"
          />
        </label>

        <div className="space-y-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-text-secondary">
            Cover Image (Optional)
          </span>
          <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border-hairline bg-bg-base">
            {previewUrl ? (
              <img src={previewUrl} alt="Cover preview" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-text-muted">
                <ImageIcon className="h-6 w-6" />
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border-hairline bg-bg-base px-3 py-1.5 text-xs font-medium text-text-primary transition-colors hover:border-border-strong hover:bg-bg-elevated">
              <Upload className="h-3.5 w-3.5 text-text-secondary" />
              <span>{coverFile ? "Change Cover" : "Upload Cover"}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={submitting}
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            {coverFile && (
              <button
                type="button"
                onClick={() => setCoverFile(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-border-hairline bg-bg-base px-2.5 py-1.5 text-xs text-text-secondary transition-colors hover:border-border-strong hover:text-live cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Remove</span>
              </button>
            )}
          </div>
        </div>

        {error && <p className="text-xs text-live">{error}</p>}

        <div className="flex justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-border-hairline bg-bg-base px-4 text-xs font-medium text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !name.trim()}
            className="h-9 rounded-lg bg-alabaster px-4 text-xs font-semibold text-bg-base transition-colors hover:bg-alabaster-hover disabled:opacity-50 cursor-pointer"
          >
            {submitting ? "Creating..." : "Create Room"}
          </button>
        </div>
      </form>
    </div>
  );
}
