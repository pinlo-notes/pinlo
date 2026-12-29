import { useMemo, useState } from "react";

import { paperInk, paperInkAt, paperStrip, paperVar } from "../../lib/colors";
import { px } from "../../lib/stage";
import { archiveWithUndo } from "../../store/undo";
import { useOverlay } from "../../store/overlay";
import type { Note, NoteId } from "../../types";
import SectionHeading from "./SectionHeading";
import { choose, fromLabel, rediscoverable, rediscoverLine, skip } from "./rediscover";
import { textHead } from "../../lib/textHead";
import { plainText } from "./reminderView";

/** The words on the card: its writing, or its checklist, as plain text. */
function preview(note: Note): string {
  // One line on the card: only the start is read.
  return [...textHead(note.body_md).split("\n"), ...note.checklist.map((item) => item.text)]
    .map((line) => plainText(line.replace(/^\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+|#+\s+|>\s*)/, "")))
    .filter((line) => line.length > 0)
    .join(" ");
}

/**
 * "Rediscover" on Expanded Home: an active, unpinned note nobody has
 * opened for four weeks, at random, as a small paper card with Open / Show
 * another / Archive it beside it. "From <date>" is when it was written. When
 * no note qualifies yet it keeps its box and says what will turn up there
 * (option 1B; it used to leave its column empty).
 *
 * Drawn to Expanded-home-*.webp (image px x 1.2): a 248 x 253 card tilted a
 * degree, 20 px in; the words and three 172 x 42 buttons 286 px in.
 */
export default function RediscoverSection({ notes }: { notes: Note[] | null }) {
  const openView = useOverlay((state) => state.view);
  const [now] = useState(() => Date.now());
  const [seed, setSeed] = useState(randomSeed);
  const [skipped, setSkipped] = useState<ReadonlySet<NoteId>>(() => new Set());

  const candidates = useMemo(() => rediscoverable(notes ?? [], now), [notes, now]);
  const note = choose(candidates, skipped, seed);
  // Not read yet: nothing, so the box does not flash its empty state.
  if (notes === null) return <div aria-hidden="true" style={{ display: "contents" }} />;
  if (!note) {
    return (
      <section aria-labelledby="home-rediscover" className="flex flex-col">
        <SectionHeading id="home-rediscover" title="Rediscover" />
        <div
          data-home-box="rediscover"
          className="flex flex-col items-center justify-center border border-[var(--color-home-card-line)] bg-[var(--color-home-card)] text-center"
          style={{
            marginTop: px(18),
            height: px(346.8),
            borderRadius: px(17),
            padding: `0 ${px(40)}`,
            gap: px(14),
            fontFamily: "var(--font-body)",
          }}
        >
          <span aria-hidden="true" style={{ fontSize: px(40), opacity: 0.7 }}>
            🕰️
          </span>
          <span className="text-[var(--color-ink)]" style={{ fontSize: `max(14px, ${px(20)})` }}>
            Nothing to rediscover yet
          </span>
          <span className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(13px, ${px(17)})`, maxWidth: px(380) }}>
            A note you haven’t opened for four weeks will turn up here, to read again or put away.
          </span>
        </div>
      </section>
    );
  }

  const title = note.title.trim() || "Untitled";
  const showAnother = () => {
    setSkipped((previous) => skip(candidates, previous, note.id));
    setSeed(randomSeed());
  };

  return (
    <section aria-labelledby="home-rediscover" className="flex flex-col">
      <SectionHeading id="home-rediscover" title="Rediscover" meta={fromLabel(note, now)} />
      <div
        data-home-box="rediscover"
        className="relative border border-[var(--color-home-card-line)] bg-[var(--color-home-card)]"
        style={{ marginTop: px(18), height: px(346.8), borderRadius: px(17), fontFamily: "var(--font-body)" }}
      >
        <button
          type="button"
          onClick={() => openView(note)}
          aria-label={`Open ${title}`}
          className="absolute flex flex-col justify-start overflow-hidden text-left"
          style={{
            left: px(24),
            top: px(21.6),
            width: px(297.6),
            height: px(303.6),
            borderRadius: px(7),
            transform: "rotate(-1deg)",
            background: paperVar(note.color),
            boxShadow: "var(--shadow-paper)",
          }}
        >
          <span aria-hidden="true" className="block" style={{ height: px(39.6), background: paperStrip(note.color) }} />
          <span
            className="block"
            style={{
              padding: `${px(19)} ${px(21.6)} 0`,
              fontFamily: "var(--font-display)",
              fontSize: `max(15px, ${px(25.2)})`,
              lineHeight: px(28.8),
              color: paperInk(note.color),
            }}
          >
            {title}
          </span>
          <span
            className="block overflow-hidden"
            style={{
              margin: `${px(10)} ${px(21.6)} 0`,
              fontSize: `max(12px, ${px(18)})`,
              lineHeight: px(28.8),
              maxHeight: `calc(${px(28.8)} * 5)`,
              color: paperInkAt(note.color, "body"),
            }}
          >
            {preview(note)}
          </span>
        </button>

        <div className="absolute flex flex-col" style={{ left: px(343.2), top: px(33), width: px(206.4) }}>
          <p className="text-[var(--color-ink-muted)]" style={{ fontSize: `max(12px, ${px(18.6)})`, lineHeight: px(29.4) }}>
            {rediscoverLine(note, now)} Still worth keeping?
          </p>
        </div>
        <div
          className="absolute flex flex-col"
          style={{ left: px(343.2), top: px(145.2), width: px(206.4), gap: px(12.6) }}
        >
          <RediscoverButton primary onClick={() => openView(note)}>
            Open
          </RediscoverButton>
          <RediscoverButton onClick={showAnother} disabled={candidates.length < 2}>
            Show another
          </RediscoverButton>
          <RediscoverButton onClick={() => void archiveWithUndo(note)}>Archive it</RediscoverButton>
        </div>
      </div>
    </section>
  );
}

function RediscoverButton({
  primary,
  disabled,
  onClick,
  children,
}: {
  primary?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`border transition-colors disabled:cursor-default disabled:text-[var(--color-ink-muted)] disabled:hover:bg-transparent ${
        primary
          ? "border-transparent bg-[var(--color-home-button)] text-[var(--color-home-button-ink)] hover:brightness-105"
          : "border-[var(--color-home-card-line)] text-[var(--color-ink)] hover:bg-[var(--color-home-card-rule)]"
      }`}
      style={{
        height: px(50.4),
        borderRadius: px(9.6),
        fontSize: `max(13px, ${px(19.2)})`,
        fontWeight: primary ? 700 : 400,
      }}
    >
      {children}
    </button>
  );
}

/** Where "at random" comes from: a fresh seed per pick (see `choose`). */
function randomSeed(): number {
  return Math.random();
}
