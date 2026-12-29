import { NOTE_COLORS, paperStrip } from "../../lib/colors";
import type { NoteKind } from "../../types";

/**
 * The pieces the Add / Edit forms share. Sizes are artboard pixels
 * times `--k`; the Simple form's are measured straight out of the maintainer's
 * `References/DarkMode/AddNote-OverlayFeature-SimpleFormUI-DarkMode.svg`.
 */
export const px = (n: number) => `calc(${n}px * var(--k, 1))`;

/** Simple | Complex — the segmented switch at the top left of every form. */
export function KindSwitch({ kind, onChange }: { kind: NoteKind; onChange: (kind: NoteKind) => void }) {
  return (
    <Segmented
      label="Note kind"
      value={kind}
      options={[
        { value: "simple", label: "simple" },
        { value: "complex", label: "complex" },
      ]}
      onChange={onChange}
    />
  );
}

/**
 * The overlays' segmented switch: KindSwitch's track and tan thumb, for any
 * short set of options (the tag editor's Normal | Attachment).
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  width = 249.7,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  width?: number;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex shrink-0 border border-[var(--color-overlay-line)]"
      style={{
        width: px(width),
        height: px(41.9),
        padding: px(2.5),
        borderRadius: px(11),
        background: "var(--color-tab-track-top)",
      }}
    >
      {options.map(({ value: option, label: text }) => {
        const active = value === option;
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option)}
            className={`flex-1 capitalize transition-colors ${
              active
                ? "bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)]"
                : "text-[var(--color-tab-ink)] hover:text-[var(--color-home-greeting)]"
            }`}
            style={{ borderRadius: px(8.5), fontFamily: "var(--font-body)", fontSize: `max(13px, ${px(16.5)})` }}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The nine papers as round swatches — the source's 32.8px dots on a 40px
 * pitch, the selected one a 40px ring.
 */
export function PaperSwatches({
  color,
  onChange,
  size = 32.8,
  pitch = 40.1,
  fit = false,
}: {
  color: string;
  onChange: (color: string) => void;
  size?: number;
  pitch?: number;
  /** Close the gaps rather than overflow when the row is narrower than drawn (a column with a scrollbar). */
  fit?: boolean;
}) {
  const gap = px(pitch - size);
  return (
    <div
      role="radiogroup"
      aria-label="Paper"
      className="flex items-center"
      // With `fit`, the drawn gap wherever the row fits and closer only when
      // it does not (the Complex column at a 1000 × 720 window loses
      // a scrollbar's width, and the ninth swatch scrolled it sideways).
      style={{
        gap: fit ? `min(${gap}, calc((100% - ${NOTE_COLORS.length} * ${px(size)}) / ${NOTE_COLORS.length - 1}))` : gap,
      }}
    >
      {NOTE_COLORS.map((option) => {
        const active = option.value.toLowerCase() === color.toLowerCase();
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={option.name}
            title={option.name}
            onClick={() => onChange(option.value)}
            className="shrink-0 rounded-full transition hover:scale-110"
            style={{
              width: px(size),
              height: px(size),
              background: option.value,
              boxShadow: active
                ? "0 0 0 calc(2px * var(--k, 1)) var(--color-overlay-panel), 0 0 0 calc(3.6px * var(--k, 1)) var(--color-home-greeting)"
                : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

/** A small key hint: `E`, `Esc`, `Ctrl ↵`. */
export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd
      className="flex items-center justify-center rounded-[4px] bg-black/12"
      style={{
        minWidth: px(22),
        height: px(22),
        padding: `0 ${px(6)}`,
        fontSize: `max(10px, ${px(12)})`,
        fontFamily: "var(--font-body)",
      }}
    >
      {children}
    </kbd>
  );
}

export { default as ChecklistField } from "./ChecklistField";

/** The paper's strip colour, for the title divider and the dashed rule. */
export const stripOf = paperStrip;
