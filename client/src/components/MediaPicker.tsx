import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { Upload, X } from "lucide-react";
import { supabase } from "../lib/supabase";

interface MediaPickerProps {
  onSelect: (type: "gif" | "sticker", url: string) => void;
  onClose: () => void;
}

interface GiphyItem {
  id: string;
  title: string;
  images: {
    fixed_width_small: { url: string };
    fixed_width: { url: string };
  };
}

interface StickerItem {
  name: string;
  url: string;
}

type Tab = "gifs" | "stickers";
const MAX_STICKER_BYTES = 2 * 1024 * 1024;
const GIPHY_API_KEY = import.meta.env.VITE_GIPHY_API_KEY as string | undefined;

function buildGiphyUrl(query: string): string {
  const key = encodeURIComponent(GIPHY_API_KEY ?? "");
  const trimmed = query.trim();
  if (!trimmed) {
    return `https://api.giphy.com/v1/gifs/trending?api_key=${key}&limit=18&rating=pg-13`;
  }
  const q = encodeURIComponent(trimmed);
  return `https://api.giphy.com/v1/gifs/search?api_key=${key}&q=${q}&limit=18&rating=pg-13`;
}

export function MediaPicker({ onSelect, onClose }: MediaPickerProps) {
  const [tab, setTab] = useState<Tab>("gifs");
  const [query, setQuery] = useState("");
  const [gifs, setGifs] = useState<GiphyItem[]>([]);
  const [stickers, setStickers] = useState<StickerItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (tab !== "gifs") return;
    if (!GIPHY_API_KEY) {
      setError("Missing GIPHY API key");
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(buildGiphyUrl(query));
        if (!res.ok) throw new Error("Failed to load GIFs");
        const json = (await res.json()) as { data?: GiphyItem[] };
        if (!cancelled) setGifs(json.data ?? []);
      } catch {
        if (!cancelled) setError("Could not load GIFs");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [tab, query]);

  const loadStickers = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { data, error: listError } = await supabase.storage
      .from("stickers")
      .list("", { limit: 100, sortBy: { column: "created_at", order: "desc" } });

    if (listError) {
      setError("Could not load stickers");
      setLoading(false);
      return;
    }

    const items = (data ?? [])
      .filter((f) => f.name && !f.name.startsWith("."))
      .map((f) => ({
        name: f.name,
        url: supabase.storage.from("stickers").getPublicUrl(f.name).data.publicUrl,
      }));
    setStickers(items);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (tab === "stickers") void loadStickers();
  }, [tab, loadStickers]);

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.size > MAX_STICKER_BYTES) {
      setError("Sticker must be 2 MB or smaller");
      return;
    }

    const sanitized = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const filename = `${Date.now()}-${sanitized}`;
    setUploading(true);
    setError(null);

    const { error: uploadError } = await supabase.storage
      .from("stickers")
      .upload(filename, file, { contentType: file.type, upsert: false });

    setUploading(false);
    if (uploadError) {
      setError(uploadError.message);
      return;
    }
    await loadStickers();
  };

  const handleDeleteSticker = async (name: string) => {
    setError(null);
    const { error: removeError } = await supabase.storage.from("stickers").remove([name]);
    if (removeError) {
      setError(removeError.message);
      return;
    }
    setStickers((prev) => prev.filter((item) => item.name !== name));
  };

  return (
    <div className="flex h-64 flex-col border-t border-border bg-surface text-xs">
      <div className="flex items-center justify-between border-b border-border px-2 py-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("gifs")}
            className={`rounded px-2.5 py-1 transition-colors ${
              tab === "gifs" ? "bg-accent font-medium text-bg" : "text-muted hover:text-ink"
            }`}
          >
            GIFs
          </button>
          <button
            type="button"
            onClick={() => setTab("stickers")}
            className={`rounded px-2.5 py-1 transition-colors ${
              tab === "stickers" ? "bg-accent font-medium text-bg" : "text-muted hover:text-ink"
            }`}
          >
            Stickers
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close media picker"
          className="rounded p-1 text-muted hover:text-ink"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {tab === "gifs" ? (
        <div className="border-b border-border p-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search GIPHY..."
            className="w-full rounded border border-border bg-bg px-2.5 py-1.5 text-xs text-ink placeholder:text-muted outline-none focus:border-accent"
          />
        </div>
      ) : (
        <div className="flex items-center justify-between border-b border-border px-2 py-1.5">
          <span className="text-[11px] text-muted">PNG, WebP, GIF (max 2 MB)</span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/webp,image/gif"
            onChange={(e) => void handleUpload(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 rounded border border-border bg-bg px-2 py-1 text-ink transition-colors hover:border-accent disabled:opacity-50"
          >
            <Upload className="h-3 w-3" />
            <span>{uploading ? "Uploading..." : "Upload"}</span>
          </button>
        </div>
      )}

      {error && <p className="px-2 pt-1.5 text-[11px] text-red-400">{error}</p>}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && <p className="py-6 text-center text-muted">Loading...</p>}

        {!loading && tab === "gifs" && (
          <div className="grid grid-cols-3 gap-1.5">
            {gifs.map((gif) => (
              <button
                key={gif.id}
                type="button"
                onClick={() => {
                  onSelect("gif", gif.images.fixed_width.url);
                  onClose();
                }}
                className="overflow-hidden rounded border border-border bg-bg transition-colors hover:border-accent"
              >
                <img
                  src={gif.images.fixed_width_small.url}
                  alt={gif.title}
                  loading="lazy"
                  className="h-20 w-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {!loading && tab === "stickers" && (
          <div className="grid grid-cols-4 gap-1.5">
            {stickers.map((sticker) => (
              <div key={sticker.name} className="group relative">
                <button
                  type="button"
                  onClick={() => {
                    onSelect("sticker", sticker.url);
                    onClose();
                  }}
                  className="flex aspect-square w-full items-center justify-center rounded border border-border bg-bg p-1 transition-colors hover:border-accent"
                >
                  <img
                    src={sticker.url}
                    alt={sticker.name}
                    loading="lazy"
                    className="h-full w-full object-contain"
                  />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleDeleteSticker(sticker.name);
                  }}
                  aria-label={`Delete ${sticker.name}`}
                  className="absolute top-0.5 right-0.5 rounded bg-black/75 p-0.5 text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-red-400"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            {stickers.length === 0 && (
              <p className="col-span-4 py-6 text-center text-muted">No stickers yet</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
