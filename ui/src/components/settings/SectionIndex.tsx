import { useSettingsSave } from "../../store/settingsSave";
import { Glyph, GLYPHS } from "./parts";

export interface IndexEntry {
  id: string;
  label: string;
  glyph: keyof typeof GLYPHS;
}

/**
 * "On this page", the wide page's left column, 236 wide: a row per
 * section with its icon, the one in view lit, a click jumps to it. Under it,
 * the quiet status box — settings apply as they change, so it says whether
 * they did. The column stays put and scrolls itself when the window is too
 * short to show all of it.
 */
export default function SectionIndex({
  entries,
  current,
  onJump,
}: {
  entries: readonly IndexEntry[];
  current: string | null;
  onJump: (id: string) => void;
}) {
  return (
    <aside
      aria-label="Settings sections"
      data-settings-index
      className="shrink-0 overflow-y-auto border-r border-[var(--color-home-panel-line)]"
      style={{ width: 236, padding: "26px 14px", scrollbarWidth: "none" }}
    >
      <nav aria-label="On this page" className="flex flex-col" style={{ gap: 2 }}>
        <span
          className="text-[var(--color-ink-muted)] uppercase"
          style={{ margin: "0 0 8px 10px", fontSize: 11, fontWeight: 600, letterSpacing: "0.08em" }}
        >
          On this page
        </span>
        {entries.map((entry) => {
          const lit = entry.id === current;
          return (
            <a
              key={entry.id}
              href={`#${entry.id}`}
              aria-current={lit ? "location" : undefined}
              data-settings-index-row
              onClick={(event) => {
                event.preventDefault();
                onJump(entry.id);
              }}
              className={`flex items-center no-underline ${
                lit
                  ? "bg-[var(--color-surface-overlay)] text-[var(--color-settings-label)]"
                  : "text-[var(--color-ink-muted)] hover:bg-[var(--color-surface-overlay)]"
              }`}
              style={{ height: 34, padding: "0 10px", gap: 10, borderRadius: 8, fontSize: 14 }}
            >
              <Glyph d={GLYPHS[entry.glyph]} />
              {entry.label}
            </a>
          );
        })}
        <SaveStatus />
      </nav>
    </aside>
  );
}

/**
 * Narrow, there is no index and so no status box: a failed save is said at
 * the top of the page instead. Nothing while all is well.
 */
export function NarrowSaveError() {
  const error = useSettingsSave((state) => state.error);
  if (!error) return null;
  return (
    <p role="alert" data-settings-narrow-error className="text-[var(--color-danger)]" style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>
      Couldn't save the last change: {error}
    </p>
  );
}

function SaveStatus() {
  const pending = useSettingsSave((state) => state.pending);
  const error = useSettingsSave((state) => state.error);
  const saving = pending > 0;
  return (
    <div
      role="status"
      data-settings-status
      className="flex flex-col border border-[var(--color-home-panel-line)] bg-[var(--color-surface)]"
      style={{ marginTop: 18, padding: "10px 12px", borderRadius: 10, gap: 2 }}
    >
      <span
        className={`flex items-center ${
          saving ? "text-[var(--color-ink-muted)]" : error ? "text-[var(--color-danger)]" : "text-[var(--color-settings-live)]"
        }`}
        style={{ gap: 7, fontSize: 12.5, fontWeight: 600 }}
      >
        {!saving && !error && <Glyph d={GLYPHS.check} size={13} strokeWidth={2.4} />}
        {saving ? "Saving…" : error ? "Couldn't save the last change" : "All changes saved"}
      </span>
      <span className="text-[var(--color-ink-muted)]" style={{ fontSize: 11.5 }}>
        {error && !saving ? error : "Settings apply as you change them."}
      </span>
    </div>
  );
}
