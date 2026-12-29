import { DESTINATIONS, OTHER_FORMATS } from "../lib/exportDestinations";
import type { ExportFormat } from "../types";
import { radioArrows } from "./settings/parts";

/**
 * The destinations (layout A): each with its tile, its name and
 * what it gives, then "Other formats: Markdown · JSON · PDF". As `choose`
 * it is a radio group (Settings' Export everything picks, then exports); as
 * `menu` each row exports at once (a note's Export…, the bulk bar).
 */
export default function ExportList({
  mode,
  value,
  many,
  onPick,
}: {
  mode: "choose" | "menu";
  value?: ExportFormat;
  /** Describe what many notes give, rather than one. */
  many: boolean;
  onPick: (format: ExportFormat) => void;
}) {
  const choosing = mode === "choose";
  return (
    <div className="flex flex-col" data-export-list>
      <div
        role={choosing ? "radiogroup" : "menu"}
        aria-label="Export to"
        onKeyDown={choosing ? radioArrows : undefined}
        className="flex flex-col"
        style={{ gap: 2 }}
      >
        {DESTINATIONS.map((destination) => {
          const on = choosing && value === destination.format;
          return (
            <button
              key={destination.format}
              type="button"
              role={choosing ? "radio" : "menuitem"}
              aria-checked={choosing ? on : undefined}
              onClick={() => onPick(destination.format)}
              data-export-destination={destination.format}
              className={`flex items-center border text-left ${
                on
                  ? "border-[var(--color-settings-pick-line)] bg-[var(--color-settings-pick)]"
                  : "border-transparent hover:bg-[var(--color-surface-overlay)]"
              }`}
              style={{ gap: 12, padding: "10px 12px", borderRadius: 10, minWidth: 0 }}
            >
              {choosing && (
                <span
                  aria-hidden="true"
                  className="shrink-0 rounded-full"
                  style={{
                    width: 16,
                    height: 16,
                    border: on ? "5px solid var(--color-settings-radio-on)" : "1.5px solid var(--color-clay-600)",
                  }}
                />
              )}
              <span
                aria-hidden="true"
                className="flex shrink-0 items-center justify-center"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  background: destination.tile,
                  color: destination.ink,
                  fontFamily: "var(--font-display)",
                  fontWeight: 700,
                  fontSize: 15,
                }}
              >
                {destination.letter}
              </span>
              <span className="flex min-w-0 flex-col" style={{ gap: 2 }}>
                <span className="text-[var(--color-settings-label)]" style={{ fontSize: 14.5, fontWeight: 600 }}>
                  {destination.name}
                </span>
                {/* On the picked row's tan, muted ink is 4.18:1 in dark; the badge ink is 5.58. */}
                <span className={on ? "text-[var(--color-settings-badge-ink)]" : "text-[var(--color-ink-muted)]"} style={{ fontSize: 12.5 }}>
                  {many ? destination.many : destination.one}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="flex flex-wrap items-center text-[var(--color-ink-muted)]" style={{ margin: 0, padding: "8px 12px 2px", gap: 10, fontSize: 13 }}>
        Other formats:
        {OTHER_FORMATS.map((entry) => {
          const on = choosing && value === entry.format;
          return (
            <button
              key={entry.format}
              type="button"
              aria-pressed={choosing ? on : undefined}
              onClick={() => onPick(entry.format)}
              className={`underline underline-offset-[3px] ${
                on ? "text-[var(--color-settings-label)]" : "text-[var(--color-settings-link)] hover:text-[var(--color-settings-link-hover)]"
              }`}
              style={{ fontWeight: on ? 700 : 600 }}
            >
              {entry.label}
            </button>
          );
        })}
      </p>
    </div>
  );
}
