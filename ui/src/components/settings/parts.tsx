import type { ButtonHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

/**
 * The Settings page's building blocks, each sized to
 * References/Settings' artboards in CSS px as written — the page does not
 * scale with the window. Colours are the `--color-settings-*` tokens (and the
 * existing tokens the drawing's hexes equal).
 */

/** A section: its heading and, under it, its card. */
export function Section({
  id,
  title,
  description,
  action,
  children,
}: {
  id: string;
  title: string;
  /** A line under the heading (Tags & apps). */
  description?: string;
  /** Right of the heading (Tags & apps' + New tag). */
  action?: ReactNode;
  children: ReactNode;
}) {
  const heading = (
    <h2
      id={`${id}-title`}
      tabIndex={-1}
      className="font-[family-name:var(--font-display)] text-[var(--color-settings-label)] outline-none"
      style={{ margin: 0, fontSize: 18, fontWeight: 600 }}
    >
      {title}
    </h2>
  );
  return (
    <section id={id} data-settings-section aria-labelledby={`${id}-title`} className="flex flex-col" style={{ gap: 12 }}>
      {description || action ? (
        <div className="flex items-end justify-between" style={{ gap: 16 }}>
          <div className="flex flex-col" style={{ gap: 6 }}>
            {heading}
            {description && (
              <p className="text-[var(--color-ink-muted)]" style={{ margin: 0, maxWidth: 560, fontSize: 13.5, lineHeight: 1.5 }}>
                {description}
              </p>
            )}
          </div>
          {action}
        </div>
      ) : (
        heading
      )}
      {children}
    </section>
  );
}

/** A card of rows; every row but the last gets a hairline under it. */
export function Card({ children, className = "", style }: { children: ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <div
      data-settings-card
      className={`border border-[var(--color-settings-line)] bg-[var(--color-settings-card)] [&>[data-rule]:not(:last-child)]:border-b [&>[data-rule]:not(:last-child)]:border-[var(--color-settings-line)] ${className}`}
      style={{ borderRadius: 14, ...style }}
    >
      {children}
    </div>
  );
}

/**
 * A row: label and explanation left, the control right. It wraps — the
 * label keeps a basis and the control drops under it when they don't fit,
 * which is how the narrow drawing stacks every row.
 */
export function Row({
  padding,
  children,
  rule = true,
  wrap = true,
  gap = 16,
  className = "",
  style,
  ...rest
}: {
  padding: string;
  children: ReactNode;
  /** A hairline under it when it is not the card's last row. */
  rule?: boolean;
  wrap?: boolean;
  gap?: number;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "children">) {
  return (
    <div
      data-rule={rule || undefined}
      data-settings-row
      className={`flex items-center ${wrap ? "flex-wrap" : ""} ${className}`}
      style={{ padding, gap, ...style }}
      {...rest}
    >
      {children}
    </div>
  );
}

/** A row's label (15/600) and its one-line explanation (13). */
export function Label({
  title,
  hint,
  htmlFor,
  id,
  basis,
  badge,
  extra,
}: {
  title: string;
  hint?: ReactNode;
  htmlFor?: string;
  id?: string;
  /** The flex basis the row wraps at; omitted, the label just grows. */
  basis?: number;
  /** Beside the title: Off / On. */
  badge?: ReactNode;
  /** A further line under the explanation (a result, a state). */
  extra?: ReactNode;
}) {
  const TitleTag = htmlFor ? "label" : "span";
  return (
    <div
      data-settings-label
      className="flex min-w-0 flex-col"
      style={{ gap: badge ? 3 : 2, flex: basis ? `1 1 ${basis}px` : "1 1 0%" }}
    >
      <TitleTag
        id={id}
        htmlFor={htmlFor}
        className="flex items-center text-[var(--color-settings-label)]"
        style={{ fontSize: 15, fontWeight: 600, gap: 8 }}
      >
        {title}
        {badge}
      </TitleTag>
      {hint && (
        <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 13, lineHeight: badge ? 1.5 : undefined }}>
          {hint}
        </span>
      )}
      {extra}
    </div>
  );
}

/** "Off" / "On" beside a row's title. */
export function Badge({ children }: { children: ReactNode }) {
  return (
    <span
      data-settings-badge
      className="flex items-center bg-[var(--color-settings-line)] text-[var(--color-settings-badge-ink)]"
      style={{ height: 20, padding: "0 8px", borderRadius: 10, fontSize: 11.5, fontWeight: 600 }}
    >
      {children}
    </span>
  );
}

const CONTROL = { height: 36, borderRadius: 9, fontSize: 13.5 } as const;

/**
 * Arrow keys in a radio group: Right/Down pick the next option,
 * Left/Up the one before, Home and End the ends, as a native radio group
 * does. Put on the `role="radiogroup"` element.
 */
export function radioArrows(event: React.KeyboardEvent<HTMLElement>) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])')];
  if (radios.length === 0) return;
  const at = radios.findIndex((radio) => radio === document.activeElement || radio.contains(document.activeElement));
  const next =
    event.key === "Home" ? 0 : event.key === "End" ? radios.length - 1 : (Math.max(at, 0) + (step ?? 0) + radios.length) % radios.length;
  event.preventDefault();
  radios[next]!.focus();
  radios[next]!.click();
}

/** The page's outline button, 36 tall. */
export function Button({
  icon,
  tone,
  children,
  className = "",
  style,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode; tone?: "danger" }) {
  return (
    <button
      type="button"
      data-settings-button
      className={`flex shrink-0 items-center border bg-transparent disabled:opacity-60 ${
        tone === "danger"
          ? "border-[var(--color-danger-border)] text-[var(--color-danger)] hover:bg-[var(--color-danger-bg)]"
          : "border-[var(--color-settings-control-line)] text-[var(--color-settings-control-ink)] hover:bg-[var(--color-surface-overlay)]"
      } ${className}`}
      style={{ ...CONTROL, padding: "0 14px", gap: 7, fontWeight: 600, ...style }}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}

/** Tan: only Set a PIN… (the drawing's one real action). */
export function PrimaryButton({ children, style, ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      data-settings-button
      className="flex shrink-0 items-center bg-[var(--color-overlay-primary)] text-[var(--color-overlay-primary-ink)] hover:brightness-105"
      style={{ ...CONTROL, padding: "0 16px", fontWeight: 700, ...style }}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Select({ style, className = "", ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      data-settings-select
      className={`border border-[var(--color-settings-control-line)] bg-[var(--color-surface-raised)] text-[var(--color-settings-control-ink)] ${className}`}
      style={{ ...CONTROL, padding: "0 10px", ...style }}
      {...rest}
    />
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      data-settings-input
      className="border border-[var(--color-settings-control-line)] bg-[var(--color-surface-raised)] text-[var(--color-settings-control-ink)] placeholder:text-[var(--color-ink-muted)]"
      style={{ ...CONTROL, padding: "0 10px", width: 180 }}
      {...props}
    />
  );
}

/** The 40 × 40 tile left of Folder sync's and PIN lock's rows. */
export function IconTile({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      data-settings-icon-tile
      className="flex shrink-0 items-center justify-center border border-[var(--color-settings-line)] bg-[var(--color-surface-raised)] text-[var(--color-ink-muted)]"
      // 40 inside its hairline, as the drawing renders it (content-box: 42 overall).
      style={{ width: 40, height: 40, borderRadius: 10, boxSizing: "content-box" }}
    >
      {children}
    </span>
  );
}

/** "SOUND", "KEYBOARD SHORTCUTS", the tag table's header. */
export function SmallCaps({ children, id, style }: { children: ReactNode; id?: string; style?: React.CSSProperties }) {
  return (
    <span
      id={id}
      className="text-[var(--color-ink-muted)] uppercase"
      style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.08em", ...style }}
    >
      {children}
    </span>
  );
}

/** The on/off switch, 44 × 26. */
export function Switch({
  on,
  onToggle,
  labelledBy,
  disabled,
}: {
  on: boolean;
  onToggle: () => void;
  labelledBy: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={onToggle}
      data-settings-switch
      className={`flex shrink-0 ${on ? "justify-end bg-[var(--color-home-switch-on)]" : "justify-start bg-[var(--color-home-switch-off)]"}`}
      style={{
        width: 44,
        height: 26,
        padding: 3,
        borderRadius: 13,
        transition: "background-color 160ms cubic-bezier(0.32, 0.72, 0, 1)",
      }}
    >
      <span
        aria-hidden="true"
        className="rounded-full bg-[var(--color-home-switch-knob)]"
        style={{ width: 20, height: 20, boxShadow: "0 1px 2px rgb(0 0 0 / 0.3)" }}
      />
    </button>
  );
}

/** One key of a shortcut. */
export function Keycap({ children }: { children: ReactNode }) {
  return (
    <kbd
      data-settings-keycap
      className="flex items-center justify-center border border-b-2 border-[var(--color-settings-control-line)] bg-[var(--color-surface-raised)] text-[var(--color-settings-control-ink)]"
      style={{ height: 26, minWidth: 26, padding: "0 8px", borderRadius: 6, fontSize: 12.5, fontFamily: "inherit" }}
    >
      {children}
    </kbd>
  );
}

/** The no-recovery warning. */
export function Caution({ children }: { children: ReactNode }) {
  return (
    <div
      data-settings-caution
      className="flex items-start border border-[var(--color-settings-caution-line)] bg-[var(--color-settings-caution-bg)] text-[var(--color-settings-caution)]"
      style={{ margin: "0 20px 18px", padding: "10px 12px", gap: 10, borderRadius: 9, fontSize: 13, lineHeight: 1.5 }}
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        style={{ flexShrink: 0, marginTop: 2 }}
      >
        <path d="M12 3l10 18H2z" />
        <path d="M12 10v4M12 17h.01" />
      </svg>
      <span>{children}</span>
    </div>
  );
}

/** What a desktop-only card says in the web build, inside the card. */
export function Unavailable() {
  return (
    <Card>
      <p className="text-[var(--color-ink-muted)]" style={{ margin: 0, padding: "16px 20px", fontSize: 13.5 }}>
        Not available in the web preview — run the desktop app.
      </p>
    </Card>
  );
}

/** The drawing's line glyphs: a 24 grid, stroke 1.9, in `currentColor`. */
export function Glyph({ d, size = 16, strokeWidth = 1.9 }: { d: string; size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d={d} />
    </svg>
  );
}

/** The drawing's tick in a tan disc: a chosen tile. */
export function Tick({ style }: { style: React.CSSProperties }) {
  return (
    <span
      aria-hidden="true"
      className="absolute flex items-center justify-center rounded-full bg-[var(--color-overlay-primary)]"
      style={{ width: 20, height: 20, ...style }}
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="var(--color-overlay-primary-ink)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M5 12l5 5 9-10" />
      </svg>
    </span>
  );
}

/** The ring round a chosen tile, and the hairline round the others. */
export function tileRing(on: boolean): string {
  return on
    ? "0 0 0 2px var(--color-surface-raised), 0 0 0 4px var(--color-home-underline)"
    : "0 0 0 1px var(--color-settings-control-line)";
}

export const GLYPHS = {
  appearance:
    "M12 3a9 9 0 100 18c1.7 0 2-1.3 1.3-2.3-.8-1-.2-2.7 1.4-2.7H17a4 4 0 004-4c0-5-4-9-9-9zM7.5 11h.01M12 7.5h.01M16.5 11h.01",
  tags: "M3 12V4h8l10 10-8 8zM7.5 7.5h.01",
  reminders: "M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 003.4 0",
  sync: "M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z",
  export: "M12 3v12M7 10l5 5 5-5M5 21h14",
  backup: "M4 7h16v12H4zM4 7l2-3h12l2 3M9 12h6",
  import: "M12 15V3M7 8l5-5 5 5M5 21h14",
  pin: "M4 10h16v11H4zM8 10V7a4 4 0 018 0v3",
  lock: "M6 10h12a2 2 0 012 2v7a2 2 0 01-2 2H6a2 2 0 01-2-2v-7a2 2 0 012-2zM8 10V7a4 4 0 018 0v3",
  floating: "M3 4h18v13H3zM8 21h8M12 17v4",
  about: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v5M12 8h.01",
  info: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 11v5M12 8h.01",
  check: "M5 12l5 5 9-10",
  plus: "M12 5v14M5 12h14",
} as const;
