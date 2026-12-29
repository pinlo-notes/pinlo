import { useEffect, useRef, useState } from "react";

import { NOTE_COLORS } from "../lib/colors";
import { RANDOM, useCompose } from "../store/compose";
import { useTheme } from "../store/theme";
import type { TypefacePreference } from "../store/theme";

/** The source's cog, centred in a 24px box (References/...-MinimizedState-*.svg). */
const GEAR_PATH =
  "M10.49,1.10C11.49,0.96 12.51,0.96 13.51,1.10C13.79,2.08 14.03,3.06 14.24,4.06C14.86,4.23 15.47,4.48 16.03,4.80C16.88,4.25 17.75,3.72 18.64,3.23C19.45,3.84 20.16,4.55 20.77,5.36C20.28,6.25 19.75,7.12 19.20,7.97C19.52,8.53 19.77,9.14 19.94,9.76C20.94,9.97 21.92,10.21 22.90,10.49C23.04,11.49 23.04,12.51 22.90,13.51C21.92,13.79 20.94,14.03 19.94,14.24C19.77,14.86 19.52,15.47 19.20,16.03C19.75,16.88 20.28,17.75 20.77,18.64C20.16,19.45 19.45,20.16 18.64,20.77C17.75,20.28 16.88,19.75 16.03,19.20C15.47,19.52 14.86,19.77 14.24,19.94C14.03,20.94 13.79,21.92 13.51,22.90C12.51,23.04 11.49,23.04 10.49,22.90C10.21,21.92 9.97,20.94 9.76,19.94C9.14,19.77 8.53,19.52 7.97,19.20C7.12,19.75 6.25,20.28 5.36,20.77C4.55,20.16 3.84,19.45 3.23,18.64C3.72,17.75 4.25,16.88 4.80,16.03C4.48,15.47 4.23,14.86 4.06,14.24C3.06,14.03 2.08,13.79 1.10,13.51C0.96,12.51 0.96,11.49 1.10,10.49C2.08,10.21 3.06,9.97 4.06,9.76C4.23,9.14 4.48,8.53 4.80,7.97C4.25,7.12 3.72,6.25 3.23,5.36C3.84,4.55 4.55,3.84 5.36,3.23C6.25,3.72 7.12,4.25 7.97,4.80C8.53,4.48 9.14,4.23 9.76,4.06C9.97,3.06 10.21,2.08 10.49,1.10ZM12.00,8.15C14.13,8.15 15.85,9.87 15.85,12.00C15.85,14.13 14.13,15.85 12.00,15.85C9.87,15.85 8.15,14.13 8.15,12.00C8.15,9.87 9.87,8.15 12.00,8.15Z";

const TYPEFACES: { value: TypefacePreference; label: string }[] = [
  { value: "comfortaa", label: "Comfortaa + Karla" },
  { value: "outfit", label: "Outfit + IBM Plex Sans" },
];

/**
 * The composer's gear: defaults for new notes — which paper, and which
 * typeface — remembered across restarts.
 *
 * Colour is a composer preference and lives in `store/compose.ts`. Typeface
 * is the app-wide pair from `store/theme.ts`, the same switch Settings →
 * Appearance shows: a note has no font of its own in the data model, so
 * "the font new notes use" can only mean the app's pair. Changing it here
 * changes it everywhere, immediately, which is worth knowing and is why the
 * popover says so rather than implying a per-note setting.
 *
 * The swatch markup is `ColorPicker`'s, deliberately — one look for a paper
 * swatch across the app, as the spec asks. What it does not borrow is the
 * opacity control: opacity is a property of a note that exists, not a
 * default for one that does not.
 */
export default function ComposerGear() {
  const [open, setOpen] = useState(false);
  const pinned = useCompose((state) => state.pinned);
  const setPinned = useCompose((state) => state.setPinned);
  const typeface = useTheme((state) => state.typeface);
  const setTypeface = useTheme((state) => state.setTypeface);
  const root = useRef<HTMLDivElement>(null);

  // Click-away and Esc, the two ways every popover in this app closes. Esc is
  // captured here rather than left to `App`'s global handler so it closes the
  // popover without also clearing the composer underneath it.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label="New note defaults"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((was) => !was)}
        className="flex items-center justify-center rounded-full transition-colors duration-[var(--duration-fast)] hover:bg-black/10"
        style={{
          // The composer's header icon step (71%, lib/colors.ts INK_STEPS).
          color: "var(--composer-icon)",
          width: "calc(32px * var(--k, 1))",
          height: "calc(32px * var(--k, 1))",
        }}
      >
        {/*
         * The Affinity source's own cog: eight rounded teeth
         * and a clear hub, redrawn into a 24px box. The earlier hand-drawn
         * star read as a flower at 18px — the maintainer's "looks really weird". The
         * stroke is heavier than the source's 0.8px so it holds at 20px, and
         * the faint fill is the source's clay-300-at-15% idea, taken from the
         * paper's own ink so it works on all nine papers.
         */}
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          style={{ width: "calc(20px * var(--k, 1))", height: "calc(20px * var(--k, 1))" }}
        >
          <path
            d={GEAR_PATH}
            fill="currentColor"
            fillOpacity={0.12}
            fillRule="evenodd"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="New note defaults"
          className="absolute top-9 right-0 z-20 flex w-72 flex-col gap-4 rounded-[var(--radius-control)] border border-[var(--color-line)] bg-[var(--color-surface-overlay)] p-4 text-[var(--color-ink)]"
          style={{ boxShadow: "var(--shadow-raised)" }}
        >
          <fieldset className="flex flex-col gap-2">
            <legend className="text-xs font-medium tracking-wide text-[var(--color-ink-muted)] uppercase">
              Paper
            </legend>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {NOTE_COLORS.map((option) => {
                const active = option.value.toLowerCase() === String(pinned).toLowerCase();
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => void setPinned(option.value)}
                    aria-label={option.name}
                    aria-pressed={active}
                    title={option.name}
                    style={{ background: option.value }}
                    className={`size-6 rounded-full border transition ${
                      active
                        ? "border-[var(--color-ink)] ring-2 ring-[var(--color-ink)] ring-offset-2 ring-offset-[var(--color-surface-overlay)]"
                        : "border-black/10 hover:scale-110"
                    }`}
                  />
                );
              })}
              {/*
               * Random is a tenth swatch rather than a checkbox: it is one of
               * the ten answers to "what colour", and it reads as one.
               */}
              <button
                type="button"
                onClick={() => void setPinned(RANDOM)}
                aria-label="Random"
                aria-pressed={pinned === RANDOM}
                title="A different paper each time the app opens"
                className={`flex size-6 items-center justify-center rounded-full border text-[10px] font-semibold transition ${
                  pinned === RANDOM
                    ? "border-[var(--color-ink)] text-[var(--color-ink)] ring-2 ring-[var(--color-ink)] ring-offset-2 ring-offset-[var(--color-surface-overlay)]"
                    : "border-[var(--color-line-strong)] text-[var(--color-ink-muted)] hover:scale-110"
                }`}
              >
                ?
              </button>
            </div>
            <p className="text-xs text-[var(--color-ink-muted)]">
              {pinned === RANDOM
                ? "A different paper each time the app opens."
                : "Every new note starts on this paper."}
            </p>
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="text-xs font-medium tracking-wide text-[var(--color-ink-muted)] uppercase">
              Typeface
            </legend>
            <div role="radiogroup" aria-label="Typeface" className="flex flex-col gap-1.5 pt-1">
              {TYPEFACES.map((option) => {
                const active = typeface === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setTypeface(option.value)}
                    className={`rounded-[var(--radius-pill)] border px-3 py-1.5 text-left text-sm ${
                      active
                        ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-surface)]"
                        : "border-[var(--color-line)] hover:bg-[var(--color-surface-raised)]"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-[var(--color-ink-muted)]">
              Sets the whole app&rsquo;s typeface, the same switch as Settings.
            </p>
          </fieldset>
        </div>
      )}
    </div>
  );
}
