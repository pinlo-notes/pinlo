import { useEffect, useId, useRef, useState } from "react";

import { paperVar } from "../../lib/colors";
import { plainSnippet } from "../../lib/plainText";
import { px } from "../../lib/stage";
import { platform } from "../../platform";
import { useHome } from "../../store/home";
import { useOverlay } from "../../store/overlay";
import type { SearchHit } from "../../types";
import ShortcutHint from "../ShortcutHint";

const RESULT_LIMIT = 8;
const DEBOUNCE_MS = 120;

/**
 * Expanded Home's search bar: the existing full-text search over notes
 * (and so over what their reminders are about), results dropping down under
 * the bar. Enter or a click opens the note's View overlay; ↑/↓ move through
 * the results; Esc closes the list, a second Esc clears the field. Ctrl F
 * (anywhere on Home) puts the cursor here — see `useHome.focusSearch`.
 *
 * The snippet is rendered as HTML for the same reason, and under the same
 * guarantee, as `SearchResults`: the core escapes the excerpt and the
 * `<mark>` tags are the only live markup in it.
 */
export default function HomeSearch() {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  // A search that failed is not a search that found nothing.
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const searchRequest = useHome((state) => state.searchRequest);
  const openView = useOverlay((state) => state.view);

  useEffect(() => {
    if (searchRequest > 0) inputRef.current?.focus();
  }, [searchRequest]);

  useEffect(() => {
    const trimmed = query.trim();
    let cancelled = false;
    const timer = setTimeout(() => {
      void (async () => {
        if (!trimmed) {
          if (!cancelled) {
            setHits([]);
            setFailed(false);
          }
          return;
        }
        try {
          const found = await (await platform()).search(trimmed, RESULT_LIMIT);
          if (!cancelled) {
            setHits(found);
            setFailed(false);
            setActive(0);
          }
        } catch {
          if (!cancelled) {
            setHits([]);
            setFailed(true);
          }
        }
      })();
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const showList = open && query.trim().length > 0;

  function choose(index: number) {
    const hit = hits[index];
    if (!hit) return;
    setOpen(false);
    openView(
      hit.note,
      hits.map((h) => h.note),
    );
  }

  return (
    <div className="relative mx-auto" style={{ width: `min(100%, ${px(1080)})` }}>
      <div
        className="flex items-center border border-[var(--color-home-field-line)] bg-[var(--color-surface)] focus-within:border-[var(--color-home-underline)] focus-within:shadow-[0_0_0_1px_var(--color-home-underline)]"
        style={{ height: px(72), borderRadius: px(14), paddingLeft: px(28), paddingRight: px(14), gap: px(18) }}
      >
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          aria-hidden="true"
          className="shrink-0 text-[var(--color-ink-muted)]"
          style={{ width: px(20), height: px(20) }}
        >
          <circle cx="8.5" cy="8.5" r="6" />
          <path d="M13 13l5 5" />
        </svg>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label="Search your notes"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && hits[active] ? `${listId}-${active}` : undefined}
          placeholder="Search your notes"
          title="Search your notes (Ctrl+F)"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              setActive((i) => Math.min(hits.length - 1, i + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              choose(active);
            } else if (event.key === "Escape") {
              event.preventDefault();
              if (showList) setOpen(false);
              else setQuery("");
            }
          }}
          className="pinlo-home-search min-w-0 flex-1 bg-transparent text-[var(--color-ink)] outline-none placeholder:text-[var(--color-ink-muted)]"
          style={{ fontFamily: "var(--font-body)", fontSize: `max(14px, ${px(20.4)})` }}
        />
        <kbd
          aria-hidden="true"
          className="shrink-0 border border-[var(--color-home-field-line)] text-[var(--color-ink-muted)]"
          style={{
            fontFamily: "var(--font-body)",
            fontSize: `max(11px, ${px(15)})`,
            padding: `${px(6)} ${px(12)}`,
            borderRadius: px(8),
          }}
        >
          Ctrl F
        </kbd>
      </div>

      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Search results"
          className="pinlo-search-results absolute inset-x-0 z-30 overflow-y-auto border border-[var(--color-home-field-line)] bg-[var(--color-overlay-panel)] shadow-[var(--shadow-raised)]"
          style={{ top: `calc(100% + ${px(8)})`, maxHeight: px(460), borderRadius: px(14), padding: px(8) }}
          // Keeps focus in the field so a click lands before blur closes the list.
          onMouseDown={(event) => event.preventDefault()}
        >
          {failed ? (
            <li role="alert" className="text-[var(--color-ink-muted)]" style={{ padding: px(12), fontSize: `max(13px, ${px(17)})` }}>
              Search isn’t working right now. Try again in a moment.
            </li>
          ) : hits.length === 0 ? (
            <li className="text-[var(--color-ink-muted)]" style={{ padding: px(12), fontSize: `max(13px, ${px(17)})` }}>
              Nothing matches “{query.trim()}”.
            </li>
          ) : (
            hits.map((hit, index) => (
              <li
                key={hit.note.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(index)}
                className={`flex cursor-pointer flex-col ${index === active ? "bg-[var(--color-overlay-button)]" : ""}`}
                style={{ padding: `${px(10)} ${px(14)}`, borderRadius: px(10), gap: px(2) }}
              >
                <span className="flex items-center text-[var(--color-ink)]" style={{ gap: px(10), fontSize: `max(14px, ${px(18)})` }}>
                  <span
                    aria-hidden="true"
                    className="shrink-0 rounded-[3px]"
                    style={{ width: px(12), height: px(12), background: paperVar(hit.note.color) }}
                  />
                  <span className="truncate">{hit.note.title || "Untitled"}</span>
                </span>
                {hit.snippet && (
                  <span
                    className="pinlo-snippet truncate text-[var(--color-ink-muted)]"
                    style={{ fontSize: `max(12px, ${px(15)})`, paddingLeft: px(22) }}
                    dangerouslySetInnerHTML={{ __html: plainSnippet(hit.snippet) }}
                  />
                )}
              </li>
            ))
          )}
          {/*
           * The corner hint at the foot of the list, which is up
           * only while the field has focus — when ↑ ↓ and Enter mean something.
           */}
          {!failed && hits.length > 0 && (
            <li role="presentation" className="flex justify-end" style={{ padding: `${px(6)} ${px(10)} ${px(2)}` }}>
              <ShortcutHint show keys={["↑ ↓ choose", "Enter open", "Esc close"]} />
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
