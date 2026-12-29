import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { type DecodedSound, playPart } from "../../lib/decodeSound";
import {
  clock,
  type Handle,
  initialSelection,
  keyMove,
  MAX_TRIM_SECONDS,
  moveHandle,
  nearestHandle,
  peaks,
  type Selection,
} from "../../lib/trim";

const BARS = 140;

/**
 * The trim editor: a sound longer than 30 seconds is cut to the
 * part the user keeps, at most 30 seconds, from anywhere in the file. The
 * waveform, a Start and an End handle (dragged, or moved with the arrow
 * keys: Shift for bigger steps, Home and End to the file's ends), ▶ to hear
 * the part, Save and Cancel. Drawn over the page like ConfirmDialog, so the
 * Alert popover and Settings → Reminders open the same one.
 */
export default function SoundTrimmer({
  name,
  sound,
  error,
  saving,
  onSave,
  onCancel,
}: {
  name: string;
  sound: DecodedSound;
  error: string | null;
  saving: boolean;
  onSave: (selection: Selection) => void;
  onCancel: () => void;
}) {
  const duration = sound.duration;
  const [selection, setSelection] = useState<Selection>(() => initialSelection(duration));
  const [playing, setPlaying] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const startHandle = useRef<HTMLDivElement>(null);
  const drag = useRef<Handle | null>(null);
  const bars = useMemo(() => {
    // Scaled to the file's own loudest point, so a quiet file still shows its shape.
    const raw = peaks(sound.channels, BARS);
    const top = Math.max(0.001, ...raw);
    return raw.map((peak) => peak / top);
  }, [sound]);

  useEffect(() => {
    startHandle.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Before the popover's own Esc.
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onCancel]);

  // Stops the part playing when the editor goes away.
  useEffect(() => () => stop.current?.(), []);

  const halt = () => {
    stop.current?.();
    stop.current = null;
  };

  const change = (next: Selection) => {
    halt();
    setSelection(next);
  };

  const timeAt = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return ((clientX - rect.left) / rect.width) * duration;
  };

  const togglePlay = () => {
    if (playing) {
      halt();
      return;
    }
    setPlaying(true);
    stop.current = playPart(sound, selection.start, selection.end, () => {
      stop.current = null;
      setPlaying(false);
    });
  };

  const pct = (seconds: number) => `${(seconds / duration) * 100}%`;
  const length = selection.end - selection.start;
  const wave = bars
    .map((peak, i) => {
      const h = Math.max(1.5, peak * 46);
      return `M${i + 0.5} ${50 - h}V${50 + h}`;
    })
    .join("");

  const handle = (which: Handle) => {
    const at = selection[which];
    const label = which === "start" ? "Start" : "End";
    return (
      <div
        ref={which === "start" ? startHandle : undefined}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={Math.round(duration * 10) / 10}
        aria-valuenow={Math.round(at * 10) / 10}
        aria-valuetext={clock(at)}
        data-trim-handle={which}
        onKeyDown={(event) => {
          const next = keyMove(selection, which, event.key, event.shiftKey, duration);
          if (next) {
            event.preventDefault();
            change(next);
          }
        }}
        onPointerDown={(event) => {
          event.stopPropagation();
          drag.current = which;
          (event.currentTarget as HTMLElement).focus();
          track.current?.setPointerCapture?.(event.pointerId);
        }}
        className="absolute top-0 bottom-0 flex cursor-ew-resize touch-none justify-center rounded-md"
        style={{ left: pct(at), width: 24, marginLeft: -12 }}
      >
        <span aria-hidden="true" className="block h-full bg-[var(--color-overlay-primary)]" style={{ width: 3, borderRadius: 2 }} />
        <span
          aria-hidden="true"
          className="absolute bg-[var(--color-overlay-primary)]"
          style={{ top: "50%", width: 12, height: 26, marginTop: -13, borderRadius: 4 }}
        />
      </div>
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[var(--color-scrim)] motion-safe:animate-[pinlo-fade-in_var(--duration-fast)_var(--ease-out)]"
      data-sound-trimmer
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pinlo-trim-title"
        aria-describedby="pinlo-trim-body"
        className="flex flex-col border border-[var(--color-overlay-line)] bg-[var(--color-overlay-panel)] text-[var(--color-home-greeting)]"
        style={{
          width: 560,
          maxWidth: "calc(100vw - 32px)",
          borderRadius: 13,
          padding: "22px 22px 18px",
          gap: 8,
          boxShadow: "0 24px 60px -20px rgb(0 0 0 / 0.55)",
        }}
      >
        <h2 id="pinlo-trim-title" style={{ fontFamily: "var(--font-display)", fontSize: 20, lineHeight: "26px" }}>
          Trim the sound
        </h2>
        <p id="pinlo-trim-body" className="text-[var(--color-ink-muted)]" style={{ fontSize: 15, lineHeight: "21px" }}>
          “{name}” is {clock(duration)} long. An alarm keeps up to {MAX_TRIM_SECONDS} seconds: drag the handles to the
          part you want.
        </p>

        <div
          ref={track}
          data-trim-track
          className="relative touch-none select-none border border-[var(--color-overlay-line)] bg-[var(--color-surface)]"
          style={{ height: 96, marginTop: 10, borderRadius: 10, overflow: "visible" }}
          onPointerDown={(event) => {
            const at = timeAt(event.clientX);
            const which = nearestHandle(selection, at);
            drag.current = which;
            change(moveHandle(selection, which, at, duration));
            track.current?.setPointerCapture?.(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (!drag.current) return;
            const which = drag.current;
            setSelection((current) => moveHandle(current, which, timeAt(event.clientX), duration));
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
        >
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${BARS} 100`}
            preserveAspectRatio="none"
            className="absolute inset-0 h-full w-full text-[var(--color-ink-muted)]"
            style={{ borderRadius: 10 }}
          >
            <path d={wave} stroke="currentColor" strokeWidth={0.55} fill="none" />
          </svg>
          {/* The parts cut away, dimmed; the part kept, framed. */}
          <div
            aria-hidden="true"
            className="absolute top-0 bottom-0 left-0 bg-[var(--color-overlay-panel)] opacity-70"
            style={{ width: pct(selection.start), borderRadius: "10px 0 0 10px" }}
          />
          <div
            aria-hidden="true"
            className="absolute top-0 right-0 bottom-0 bg-[var(--color-overlay-panel)] opacity-70"
            style={{ left: pct(selection.end), borderRadius: "0 10px 10px 0" }}
          />
          <div
            aria-hidden="true"
            className="absolute top-0 bottom-0 border-y-2 border-[var(--color-overlay-primary)]"
            style={{ left: pct(selection.start), width: pct(length) }}
          />
          {handle("start")}
          {handle("end")}
        </div>

        <div className="flex flex-wrap items-center" style={{ gap: "6px 14px", marginTop: 6, fontSize: 14 }}>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={playing ? "Stop" : "Play the part kept"}
            className="flex shrink-0 items-center justify-center border border-[var(--color-overlay-line)] hover:bg-[var(--color-overlay-button)]"
            style={{ width: 36, height: 36, borderRadius: 8 }}
          >
            {playing ? (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <rect x="2" y="2" width="8" height="8" rx="1" />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                <path d="M2.5 1l8.5 5-8.5 5z" />
              </svg>
            )}
          </button>
          <span className="tabular-nums" data-trim-times>
            {clock(selection.start)} – {clock(selection.end)}
          </span>
          <span className="text-[var(--color-ink-muted)] tabular-nums">{length.toFixed(1)} seconds</span>
        </div>
        <p className="text-[var(--color-ink-muted)]" style={{ fontSize: 13, lineHeight: "18px" }}>
          Arrow keys move a handle; Shift moves it further.
        </p>

        {error && (
          <p role="alert" className="text-[var(--color-overlay-danger)]" style={{ fontSize: 14 }}>
            {error}
          </p>
        )}

        <div className="flex justify-end" style={{ gap: 10, marginTop: 10 }}>
          <button
            type="button"
            onClick={onCancel}
            className="border border-[var(--color-overlay-line)] font-semibold hover:bg-[var(--color-overlay-button)]"
            style={{ height: 36, padding: "0 16px", borderRadius: 8, fontSize: 15 }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              halt();
              onSave(selection);
            }}
            className="bg-[var(--color-overlay-primary)] font-semibold text-[var(--color-overlay-primary-ink)] hover:brightness-95 disabled:opacity-60"
            style={{ height: 36, padding: "0 16px", borderRadius: 8, fontSize: 15 }}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
