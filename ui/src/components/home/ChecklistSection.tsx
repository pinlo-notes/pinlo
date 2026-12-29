import { useMemo, useState } from "react";

import { paperInk, paperInkAt, paperVar } from "../../lib/colors";
import { px } from "../../lib/stage";
import { useNotes } from "../../store/notes";
import { useOverlay } from "../../store/overlay";
import type { Note } from "../../types";
import SectionHeading from "./SectionHeading";
import { buildOpenChecklists, checklistMeta, tickPatch, type OpenChecklist, type OpenItem } from "./openChecklists";

/**
 * "Open checklist items" on Expanded Home: the unticked items of up to
 * four notes, one card per note headed in its paper colour with "N left".
 * A tick writes straight back to the note; the item stays on the card,
 * ticked, until Home is next opened, so a slip can be undone where it
 * happened. A click on a card's head, or "+N more", opens the note.
 *
 * Drawn to Expanded-home-*.webp (image px x 1.2): two columns 465 image px
 * wide with a 20 px gap, a 42 px paper head, rows 42.5 px apart.
 */
export default function ChecklistSection({ notes, columns = 2 }: { notes: Note[] | null; columns?: 1 | 2 }) {
  const updateNote = useNotes((state) => state.updateNote);
  const openView = useOverlay((state) => state.view);
  const [keep, setKeep] = useState<ReadonlySet<string>>(() => new Set());

  const { cards, left, notes: count } = useMemo(() => buildOpenChecklists(notes ?? [], keep), [notes, keep]);

  const tick = (note: Note, item: OpenItem) => {
    setKeep((previous) => new Set(previous).add(item.key));
    void updateNote(tickPatch(note, item.ref));
  };

  return (
    <section aria-labelledby="home-checklists">
      <SectionHeading id="home-checklists" title="Open checklist items" meta={notes ? checklistMeta(left, count) : null} />
      {notes !== null && cards.length === 0 ? (
        <p
          className="text-[var(--color-ink-muted)]"
          style={{ marginTop: px(18), fontFamily: "var(--font-body)", fontSize: `max(13px, ${px(17)})` }}
        >
          No open checklist items — every box is ticked.
        </p>
      ) : (
        <div
          className={`grid items-start ${columns === 2 ? "grid-cols-2" : "grid-cols-1"}`}
          data-home-box="checklists"
          style={{ marginTop: px(18), columnGap: px(24), rowGap: px(26.4) }}
        >
          {cards.map((card) => (
            <ChecklistCard
              key={card.note.id}
              card={card}
              onTick={(item) => tick(card.note, item)}
              onOpen={() => openView(card.note)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function ChecklistCard({
  card,
  onTick,
  onOpen,
}: {
  card: OpenChecklist;
  onTick: (item: OpenItem) => void;
  onOpen: () => void;
}) {
  const { note } = card;
  const title = note.title.trim() || "Untitled";
  return (
    <div
      role="group"
      aria-label={`${title}, ${card.left} left`}
      data-home-card="checklist"
      className="overflow-hidden border border-[var(--color-home-card-line)] bg-[var(--color-home-card)]"
      style={{ borderRadius: px(17), fontFamily: "var(--font-body)" }}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${title}`}
        className="flex w-full items-center justify-between text-left"
        style={{
          height: px(50.4),
          padding: `0 ${px(21.6)} 0 ${px(22.8)}`,
          gap: px(12),
          background: paperVar(note.color),
          color: paperInk(note.color),
        }}
      >
        <span
          className="min-w-0 truncate"
          style={{ fontFamily: "var(--font-display)", fontSize: `max(14px, ${px(21.6)})` }}
        >
          {title}
        </span>
        <span
          className="shrink-0"
          data-contrast-accepted="label step 58% by design (lib/colors.ts INK_STEPS)"
          style={{ color: paperInkAt(note.color, "label"), fontSize: `max(12px, ${px(16.8)})` }}
        >
          {card.left} left
        </span>
      </button>
      <ul style={{ padding: `${px(9)} 0 ${px(13)}` }}>
        {card.items.map((item) => (
          <li
            key={item.key}
            className="flex items-center"
            style={{
              height: px(51),
              paddingLeft: `calc(${px(22.8)} + ${item.depth} * ${px(28.8)})`,
              paddingRight: px(21.6),
              gap: px(16.8),
            }}
          >
            <input
              type="checkbox"
              className="pinlo-paper-check shrink-0"
              checked={item.done}
              onChange={() => onTick(item)}
              aria-label={item.text || "Untitled item"}
              style={
                {
                  width: `max(14px, ${px(21.6)})`,
                  height: `max(14px, ${px(21.6)})`,
                  "--check-ink": "var(--color-ink-muted)",
                  "--paper": "var(--color-home-card)",
                } as React.CSSProperties
              }
            />
            <span
              className={`min-w-0 truncate ${
                item.done ? "text-[var(--color-ink-muted)] line-through" : "text-[var(--color-ink)]"
              }`}
              style={{ fontSize: `max(13px, ${px(19.2)})` }}
            >
              {item.text}
            </span>
          </li>
        ))}
        {card.more > 0 && (
          <li style={{ paddingLeft: px(22.8) }}>
            <button
              type="button"
              onClick={onOpen}
              className="text-[var(--color-ink-muted)] transition-colors hover:text-[var(--color-home-heading)]"
              style={{ height: px(36), fontSize: `max(12px, ${px(16.8)})` }}
            >
              +{card.more} more
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
