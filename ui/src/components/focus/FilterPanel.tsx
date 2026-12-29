import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";

import { matchTags, orderForPicking } from "../../lib/tags";
import type { Attachment, FocusPlace, Tag, TagId } from "../../types";
import AttachList from "../overlay/AttachList";
import { BellIcon, CheckIcon, CodeIcon, MonitorIcon, SearchIcon } from "../overlay/icons";
import { SheetLabel } from "./SearchPanel";

interface FilterPanelProps {
  alsoInApp: boolean;
  hasReminder: boolean;
  /** How many of this board's cards each would keep. */
  alsoInAppCount: number;
  hasReminderCount: number;
  onAlsoInApp: (on: boolean) => void;
  onHasReminder: (on: boolean) => void;
  /** The places to tick: the desktop, then the apps. Empty where they can't be (no Apps list). */
  places: FocusPlace[];
  picks: readonly string[];
  onPick: (place: string, on: boolean) => void;
  tags: Tag[];
  tagIds: ReadonlySet<TagId>;
  onTag: (id: TagId, on: boolean) => void;
  onClear: () => void;
  /** Attaches a tag to an app (`null` detaches it): it becomes an attachment tag. */
  onAttach: (tag: Tag, attachment: Attachment | null) => void;
}

/**
 * Filter (`focused-filter-*`, ÷ 1.5625): a 299 px sheet centred
 * under the button. Show only — Also in an app, Has a reminder, each with
 * its count — and Clear; then the places, to see several apps' notes on one
 * board: Desktop first, for its own notes, then the apps
 * as the bar's drop-down lists them, each with its icon and count. The board
 * shows exactly what is ticked; with nothing ticked, the drop-down's place.
 * Then the tags, each with Attach to app… or, once
 * attached, the app's chip. Either steps to the app list ("Attach to…"'s:
 * apps seen in front, apps in use, a typed .exe), and choosing one makes the
 * tag an attachment tag. The line at the foot says what that means.
 *
 * The tags come through F1.7's tag selector list: a
 * search field (a name or an app), the ticked tags first and then A–Z (as
 * they were when the sheet opened), a scroll after ~8 rows; ↑ / ↓ and Enter
 * work from the search, and Esc there clears what was typed before it
 * closes the sheet. No create row: a tag no card carries filters to nothing.
 */
/** Tag rows shown before the list scrolls. */
const VISIBLE_TAG_ROWS = 8;
/** App rows shown before theirs does: half a row more, so a longer list looks cut. */
const VISIBLE_APP_ROWS = 4.5;

export default function FilterPanel({
  alsoInApp,
  hasReminder,
  alsoInAppCount,
  hasReminderCount,
  onAlsoInApp,
  onHasReminder,
  places,
  picks,
  onPick,
  tags,
  tagIds,
  onTag,
  onClear,
  onAttach,
}: FilterPanelProps) {
  const [attaching, setAttaching] = useState<Tag | null>(null);
  const anything = alsoInApp || hasReminder || picks.length > 0 || tagIds.size > 0;
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [tickedAtOpen] = useState(() => new Set(tagIds));
  const listRef = useRef<HTMLDivElement>(null);
  const rows = matchTags(orderForPicking(tags, tickedAtOpen), query);
  const current = Math.min(active, rows.length - 1);

  useEffect(() => {
    if (current < 0) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    let handled = true;
    if (event.key === "ArrowDown") setActive(Math.min(current + 1, rows.length - 1));
    else if (event.key === "ArrowUp") setActive(Math.max(current - 1, 0));
    else if (event.key === "Enter" && current >= 0 && rows[current]) {
      const tag = rows[current]!;
      onTag(tag.id, !tagIds.has(tag.id));
    } else if (event.key === "Escape" && query !== "") {
      setQuery("");
      setActive(-1);
    } else handled = false;
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div
      role="group"
      aria-label="Filter options"
      data-focus-filter
      // Never past the screen's foot: on a short screen the two lists give
      // up their height first (they are the parts that scroll).
      className="focus-sheet absolute left-1/2 flex -translate-x-1/2 flex-col"
      style={
        {
          top: "calc(100% + 18px)",
          width: 299,
          maxHeight: "calc(100vh - 115px)",
          padding: "13px 9px 13px",
          ["--k" as string]: 0.9,
        } as CSSProperties
      }
    >
      {attaching ? (
        <AttachList
          current={
            attaching.attached_target
              ? { target: attaching.attached_target, label: attaching.attached_label || attaching.attached_target }
              : null
          }
          detachLabel={attaching.attached_target ? `Detach from ${attaching.attached_label || attaching.attached_target}` : null}
          onBack={() => setAttaching(null)}
          onAttach={(attachment) => {
            onAttach(attaching, attachment);
            setAttaching(null);
          }}
        />
      ) : (
        <>
          <div className="flex items-center justify-between" style={{ paddingRight: 8 }}>
            <SheetLabel>Show only</SheetLabel>
            <button
              type="button"
              onClick={onClear}
              disabled={!anything}
              className="focus-sheet-link"
              aria-label="Clear the filter"
            >
              Clear
            </button>
          </div>
          <div style={{ marginTop: 9 }}>
            <FilterRow
              checked={alsoInApp}
              onChange={onAlsoInApp}
              icon={<CodeIcon size={16} />}
              label="Also in an app"
              end={<span className="focus-sheet-sub" style={{ fontSize: 12.5 }}>{alsoInAppCount}</span>}
            />
            <FilterRow
              checked={hasReminder}
              onChange={onHasReminder}
              icon={<BellIcon size={16} />}
              label="Has a reminder"
              end={<span className="focus-sheet-sub" style={{ fontSize: 12.5 }}>{hasReminderCount}</span>}
            />
          </div>

          {places.length > 0 && (
            <>
              <div aria-hidden="true" className="focus-sheet-rule shrink-0" style={{ margin: "8px 7px 0" }} />
              <div style={{ marginTop: 18 }}>
                <SheetLabel>Apps</SheetLabel>
              </div>
              <div
                role="group"
                aria-label="Apps"
                className="overflow-y-auto"
                style={{ marginTop: 6, maxHeight: 38 * VISIBLE_APP_ROWS, scrollbarWidth: "thin" }}
              >
                {places.map((place) => (
                  <FilterRow
                    key={place.place}
                    checked={picks.includes(place.place)}
                    onChange={(on) => onPick(place.place, on)}
                    icon={
                      place.icon ? (
                        <img src={place.icon} alt="" width={16} height={16} className="focus-menu-icon" />
                      ) : place.place.startsWith("app:") ? (
                        <CodeIcon size={16} />
                      ) : (
                        <MonitorIcon size={16} />
                      )
                    }
                    label={place.label}
                    end={<span className="focus-sheet-sub" style={{ fontSize: 12.5 }}>{place.count}</span>}
                  />
                ))}
              </div>
            </>
          )}

          {tags.length > 0 && (
            <>
              <div aria-hidden="true" className="focus-sheet-rule shrink-0" style={{ margin: "8px 7px 0" }} />
              <div style={{ marginTop: 18 }}>
                <SheetLabel>Tags</SheetLabel>
              </div>
              <label
                className="focus-sheet-field flex shrink-0 items-center"
                style={{ margin: "9px 8px 0", height: 34, padding: "0 10px", gap: 8, borderRadius: 9, border: "1px solid var(--color-focus-line)" }}
              >
                <span aria-hidden="true" className="focus-sheet-sub flex">
                  <SearchIcon size={15} />
                </span>
                <input
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(event.target.value === "" ? -1 : 0);
                  }}
                  onKeyDown={onSearchKey}
                  aria-label="Find a tag"
                  placeholder="Find a tag"
                  className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-[var(--color-focus-hint)]"
                  style={{ fontSize: 14 }}
                />
              </label>
              <div
                ref={listRef}
                className="overflow-y-auto"
                style={{ marginTop: 6, maxHeight: 38 * VISIBLE_TAG_ROWS, scrollbarWidth: "thin" }}
              >
                {rows.length === 0 && (
                  <p className="focus-sheet-sub" style={{ padding: "8px 10px", fontSize: 13.5 }}>
                    No tag matches.
                  </p>
                )}
                {rows.map((tag, index) => {
                  const app = tag.attached_target ? tag.attached_label || tag.attached_target : null;
                  return (
                    <FilterRow
                      key={tag.id}
                      index={index}
                      active={index === current}
                      checked={tagIds.has(tag.id)}
                      onChange={(on) => onTag(tag.id, on)}
                      icon={<span style={{ fontSize: 16, fontWeight: 600 }}>#</span>}
                      label={tag.name}
                      end={
                        <button
                          type="button"
                          onClick={() => setAttaching(tag)}
                          aria-label={app ? `#${tag.name} is attached to ${app}. Change` : `Attach #${tag.name} to an app`}
                          className={app ? "focus-tag-app" : "focus-tag-attach"}
                        >
                          {app ? (
                            <>
                              <CodeIcon size={13} className="shrink-0" />
                              <span className="truncate">{app}</span>
                            </>
                          ) : (
                            "Attach to app…"
                          )}
                        </button>
                      }
                    />
                  );
                })}
              </div>
            </>
          )}

          <p className="focus-sheet-sub" style={{ margin: "10px 8px 0", fontSize: 12.5, lineHeight: "18px" }}>
            Tags attached to an app float only while that app is in front.
          </p>
        </>
      )}
    </div>
  );
}

/** A checkbox row: the box, an icon, the label, and something at its end. */
function FilterRow({
  checked,
  onChange,
  icon,
  label,
  end,
  index,
  active,
}: {
  index?: number;
  active?: boolean;
  checked: boolean;
  onChange: (on: boolean) => void;
  icon: ReactNode;
  label: string;
  end: ReactNode;
}) {
  return (
    <div
      data-index={index}
      className={`focus-sheet-row flex items-center ${active ? "focus-sheet-row-active" : ""}`}
      style={{ height: 38, padding: "0 8px", gap: 11, borderRadius: 9 }}
    >
      <label className="flex min-w-0 flex-1 cursor-pointer items-center" style={{ gap: 11 }}>
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="peer sr-only"
        />
        <span aria-hidden="true" className="focus-check">
          {checked && <CheckIcon size={12} />}
        </span>
        <span aria-hidden="true" className="flex w-4 shrink-0 justify-center focus-sheet-sub">
          {icon}
        </span>
        <span className="truncate" style={{ fontSize: 15 }}>
          {label}
        </span>
      </label>
      <span className="flex min-w-0 shrink-0 justify-end" style={{ maxWidth: 130 }}>
        {end}
      </span>
    </div>
  );
}
