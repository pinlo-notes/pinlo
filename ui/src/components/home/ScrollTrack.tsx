import { useEffect, useRef, useState } from "react";

import { px } from "../../lib/stage";

interface Metrics {
  /** Where the thumb starts, as a fraction of the track. */
  start: number;
  /** How much of the track the thumb covers. */
  size: number;
}

function measure(row: HTMLElement): Metrics {
  const { scrollLeft, scrollWidth, clientWidth } = row;
  if (scrollWidth <= clientWidth + 1) return { start: 0, size: 1 };
  const size = clientWidth / scrollWidth;
  return { start: (scrollLeft / (scrollWidth - clientWidth)) * (1 - size), size };
}

/**
 * The thin bar under a sideways-scrolling row on Expanded Home: a
 * clay track the row's full width, with a darker thumb sized to how much of
 * the row is in view and placed where the view is. Drawn instead of the
 * native scrollbar, which the reference does not show.
 *
 * The thumb drags; a press on the track pages towards it. When the row does
 * not overflow, the thumb fills the track, as the reference's short rows do.
 */
export default function ScrollTrack({
  row,
  label,
}: {
  /** The scrolling row (from a callback ref, so this re-subscribes when it mounts). */
  row: HTMLElement | null;
  /** What the row is, for the accessible name: "Recent notes". */
  label: string;
}) {
  const [metrics, setMetrics] = useState<Metrics>({ start: 0, size: 1 });
  const trackRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointer: number; scroll: number } | null>(null);

  useEffect(() => {
    if (!row) return;
    const update = () => setMetrics(measure(row));
    const frame = requestAnimationFrame(update);
    row.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(row);
    for (const child of Array.from(row.children)) observer?.observe(child);
    return () => {
      cancelAnimationFrame(frame);
      row.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [row]);

  const scrollable = metrics.size < 1;

  function onTrackPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const track = trackRef.current;
    if (!row || !track || !scrollable || event.target !== track) return;
    const box = track.getBoundingClientRect();
    const at = (event.clientX - box.left) / box.width;
    row.scrollBy({ left: at < metrics.start ? -row.clientWidth : row.clientWidth, behavior: "smooth" });
  }

  function onThumbPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!row || !scrollable) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { pointer: event.clientX, scroll: row.scrollLeft };
  }

  function onThumbPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const track = trackRef.current;
    const start = drag.current;
    if (!start || !row || !track) return;
    const travel = track.clientWidth * (1 - metrics.size);
    if (travel <= 0) return;
    const ratio = (event.clientX - start.pointer) / travel;
    row.scrollTo({ left: start.scroll + ratio * (row.scrollWidth - row.clientWidth) });
  }

  return (
    <div
      ref={trackRef}
      role="scrollbar"
      aria-label={`${label} scroll position`}
      aria-orientation="horizontal"
      aria-controls={row?.id || undefined}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(scrollable ? (metrics.start / (1 - metrics.size)) * 100 : 0)}
      onPointerDown={onTrackPointerDown}
      className="relative w-full rounded-full bg-[var(--color-home-track)]"
      style={{ height: `max(3px, ${px(5)})` }}
    >
      <div
        onPointerDown={onThumbPointerDown}
        onPointerMove={onThumbPointerMove}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        className={`absolute inset-y-0 rounded-full bg-[var(--color-home-thumb)] ${scrollable ? "cursor-grab active:cursor-grabbing" : ""}`}
        style={{ left: `${metrics.start * 100}%`, width: `${metrics.size * 100}%` }}
      />
    </div>
  );
}
