import { useState, type CSSProperties } from "react";

import { imageUrl, useImagesFolder, withImages } from "../lib/images";
import { platform } from "../platform";
import type { NoteImage } from "../types";
import { CloseIcon, ImageIcon, PlusIcon } from "./overlay/icons";

/**
 * Images in notes. One picture as it is shown everywhere, and the
 * three arrangements built from it:
 *
 *   ViewPictures   View: small at their own shape, a click enlarges one
 *                  (every picture full width until then).
 *   ImageStrip     a card's pictures in a strip along its bottom, "+N" for
 *                  the rest (a band across the card's top until then).
 *   NoteImagesField  the forms: thumbnails with ×, and Add image.
 *
 * Where there is no images folder (the web build, desktop first) a picture
 * is a placeholder with its icon.
 */

/** One picture. `fit` cover crops to the box; contain keeps all of it. */
export function NotePicture({
  image,
  fit = "contain",
  style,
  className = "",
  rounded = 8,
}: {
  image: NoteImage;
  fit?: "cover" | "contain";
  style?: CSSProperties;
  className?: string;
  rounded?: number | string;
}) {
  const dir = useImagesFolder();
  const url = imageUrl(dir, image.file);
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    return (
      <span
        role="img"
        aria-label="Picture"
        data-note-image={image.id}
        className={`flex items-center justify-center bg-black/10 text-[var(--color-ink-muted)] ${className}`}
        style={{ aspectRatio: `${image.width} / ${image.height}`, borderRadius: rounded, ...style }}
      >
        <ImageIcon size={22} />
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      data-note-image={image.id}
      draggable={false}
      loading="lazy"
      decoding="async"
      onError={() => setBroken(true)}
      className={`block select-none ${className}`}
      style={{
        objectFit: fit,
        borderRadius: rounded,
        ...(fit === "contain" ? { aspectRatio: `${image.width} / ${image.height}` } : {}),
        ...style,
      }}
    />
  );
}

/** How many columns `count` pictures sit in, at most `max`. */
export function gridColumns(count: number, max = 3): number {
  if (count <= 1) return 1;
  if (count <= 4) return Math.min(2, max);
  return Math.min(3, max);
}

/** A picture's height in View while small. */
export const VIEW_PICTURE_HEIGHT = 140;

/**
 * View's pictures: small by default, each at its own
 * shape (one height, its own width, never wider than the note), side by side,
 * with the note's text right under them rather than pushed off by full-size
 * pictures. A click on one enlarges it to a viewable size: the note's width,
 * never taller than most of the window, so a 4K picture never takes over; a
 * second click shrinks it back. Each picture on its own.
 */
export function ViewPictures({ images, label = "Pictures" }: { images: NoteImage[]; label?: string }) {
  const [enlarged, setEnlarged] = useState<ReadonlySet<string>>(new Set());
  if (images.length === 0) return null;
  const toggle = (id: string) =>
    setEnlarged((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div role="group" aria-label={label} data-image-grid className="flex flex-wrap items-start" style={{ gap: 10 }}>
      {images.map((image, index) => {
        const big = enlarged.has(image.id);
        const shape = image.width / Math.max(1, image.height);
        return (
          <button
            key={image.id}
            type="button"
            aria-pressed={big}
            aria-label={`${big ? "Shrink" : "Enlarge"} picture ${index + 1}`}
            title={big ? "Click to shrink" : "Click to enlarge"}
            onClick={() => toggle(image.id)}
            className={`shrink-0 ${big ? "cursor-zoom-out" : "cursor-zoom-in"}`}
            style={
              big
                ? { width: "100%", aspectRatio: `${image.width} / ${Math.max(1, image.height)}`, maxHeight: "70vh" }
                : { width: `${Math.round(VIEW_PICTURE_HEIGHT * shape)}px`, height: `${VIEW_PICTURE_HEIGHT}px`, maxWidth: "100%" }
            }
          >
            <NotePicture image={image} rounded={10} style={{ width: "100%", height: "100%" }} />
          </button>
        );
      })}
    </div>
  );
}

/** How many pictures a card's strip shows; "+N" counts the rest. */
export const STRIP_MAX = 3;

/**
 * A card's pictures (Home, Your Notes): a strip along
 * the card's bottom, up to three, each at its own shape (one height, never
 * wider than twice it), "+N" after them for the rest. The title and the text
 * keep the card's full width above it. In a narrow card the pictures give up
 * width (cropped, never under 0.6 of the height) rather than spill.
 */
export function ImageStrip({ images, height, gap = 6 }: { images: NoteImage[]; height: number | string; gap?: number }) {
  if (images.length === 0) return null;
  const shown = images.slice(0, STRIP_MAX);
  const rest = images.length - shown.length;
  const h = typeof height === "number" ? `${height}px` : height;
  return (
    <div data-image-strip className="flex w-full shrink-0 items-center overflow-hidden" style={{ gap, height: h }}>
      {shown.map((image) => {
        const shape = Math.min(2, Math.max(0.6, image.width / Math.max(1, image.height)));
        return (
          <span
            key={image.id}
            className="block h-full"
            style={{ flex: "0 1 auto", width: `calc(${h} * ${shape.toFixed(3)})`, minWidth: `calc(${h} * 0.6)` }}
          >
            <NotePicture image={image} fit="cover" rounded={6} style={{ width: "100%", height: "100%" }} />
          </span>
        );
      })}
      {rest > 0 && (
        <span className="shrink-0 font-bold" style={{ fontSize: 12, opacity: 0.8 }}>
          +{rest}
        </span>
      )}
    </div>
  );
}

/**
 * The forms' pictures: thumbnails `height` tall, × to take one out, and Add
 * image (the system's picker). Pasting and dropping are the form's (they work
 * anywhere on it); the hint says so.
 */
export function NoteImagesField({
  images,
  onChange,
  height = 64,
  ink,
}: {
  images: NoteImage[];
  onChange: (images: NoteImage[]) => void;
  height?: number;
  /** The text colour on the paper it sits on. */
  ink?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  // No images folder: the web build, which keeps no pictures yet.
  // Add image would do nothing there, so it is not offered; a
  // picture a note already has still shows, with its ×.
  const canAdd = useImagesFolder() !== null;
  if (!canAdd && images.length === 0) return null;
  async function add() {
    setError(null);
    try {
      const host = await platform();
      const picked = await host.pickImages();
      if (picked.length > 0) onChange(withImages(images, picked));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }
  return (
    <div role="group" aria-label="Note pictures" className="flex flex-wrap items-center" style={{ gap: 8, color: ink }}>
      {images.map((image, index) => (
        <span key={image.id} className="group relative shrink-0" style={{ height }}>
          <NotePicture
            image={image}
            fit="cover"
            rounded={7}
            style={{ height, width: Math.round(Math.min(height * 2.2, Math.max(height * 0.6, (height * image.width) / Math.max(1, image.height)))) }}
          />
          <button
            type="button"
            aria-label={`Remove picture ${index + 1}`}
            title="Remove picture"
            onClick={() => onChange(images.filter((other) => other.id !== image.id))}
            className="absolute flex items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"
            style={{ top: 4, right: 4, width: 20, height: 20 }}
          >
            <CloseIcon size={12} />
          </button>
        </span>
      ))}
      {/* In the paper's ink, not dimmed: at 80 % and
          70 % of that it measured 3.33-3.85 and 2.23-2.72:1. The dashed border
          says "drop here". */}
      {canAdd && (
        <button
          type="button"
          onClick={() => void add()}
          aria-label="Add image"
          title="Add image — or paste or drop pictures on the form"
          className="flex shrink-0 items-center justify-center rounded-lg border border-dashed border-current/40 transition hover:bg-black/5"
          style={{ height, minWidth: images.length > 0 ? height : undefined, padding: images.length > 0 ? 0 : "0 12px", gap: 6, fontSize: 13 }}
        >
          {images.length > 0 ? (
            <PlusIcon size={18} />
          ) : (
            <>
              <ImageIcon size={18} />
              <span>Add image</span>
              <span>· or paste / drop</span>
            </>
          )}
        </button>
      )}
      {error && (
        <span role="alert" style={{ fontSize: 12.5 }}>
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * A board card's pictures (the Focused board): every picture
 * whole, in a grid filling the card's spare height, so a resized card shows
 * its references bigger. The text sits under it.
 */
export function BoardPictures({ images }: { images: NoteImage[] }) {
  const columns = gridColumns(images.length, 3);
  const rows = Math.ceil(images.length / columns);
  return (
    <div
      role="group"
      aria-label="Pictures"
      data-board-pictures
      className="grid min-h-0"
      style={{
        flex: "1 1 0",
        minHeight: 56,
        marginBottom: 6,
        gap: 4,
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
      }}
    >
      {images.map((image) => (
        <NotePicture
          key={image.id}
          image={image}
          rounded={6}
          style={{ width: "100%", height: "100%", minHeight: 0, aspectRatio: "auto", background: "rgb(0 0 0 / 0.06)" }}
        />
      ))}
    </div>
  );
}
