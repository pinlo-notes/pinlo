import type { ReactNode } from "react";

import { px } from "../../lib/stage";

/**
 * A section heading on Expanded Home, as the reference draws them:
 * the display face, a short rule under the first word only, and on the right
 * either a quiet count ("8 left across 4 notes") or a clay "See all".
 *
 * Measured off `References/ExpandedHome/Expanded-home-*.webp` at image px x
 * 1.2 (the image is 1600 wide, the artboard 1920). 27.1 artboard px is the
 * size that sets "Recent Sticky Notes" 230 image px wide, as drawn. The rule
 * sits just under the words and is the first word's width, clay 300 on
 * dark, clay 500 on light.
 */
export default function SectionHeading({
  id,
  title,
  meta,
  onSeeAll,
  seeAllLabel,
}: {
  id: string;
  title: string;
  /** A count or range shown on the right in muted ink. */
  meta?: ReactNode;
  /** Shows "See all" on the right instead of `meta`. */
  onSeeAll?: () => void;
  /** Accessible name for "See all", e.g. "See all notes". */
  seeAllLabel?: string;
}) {
  const space = title.indexOf(" ");
  const first = space === -1 ? title : title.slice(0, space);
  const rest = space === -1 ? "" : title.slice(space);

  return (
    <div className="flex items-baseline justify-between" style={{ gap: px(16) }}>
      <h2
        id={id}
        className="text-[var(--color-home-heading)]"
        style={{
          fontFamily: "var(--font-display)",
          fontWeight: 400,
          fontSize: `max(17px, ${px(27.1)})`,
          lineHeight: px(40),
          whiteSpace: "nowrap",
        }}
      >
        <span className="relative">
          {first}
          <span
            aria-hidden="true"
            className="absolute left-0 bg-[var(--color-home-underline)]"
            style={{ top: "100%", width: "100%", height: `max(1px, ${px(2.4)})`, marginTop: px(1) }}
          />
        </span>
        {rest}
      </h2>
      {onSeeAll ? (
        <button
          type="button"
          onClick={onSeeAll}
          aria-label={seeAllLabel}
          className="shrink-0 text-[var(--color-ink-muted)] transition-colors hover:text-[var(--color-home-heading)]"
          style={{ fontFamily: "var(--font-body)", fontSize: `max(13px, ${px(19)})` }}
        >
          See all
        </button>
      ) : meta ? (
        <span
          className="shrink-0 text-[var(--color-ink-muted)]"
          style={{ fontFamily: "var(--font-body)", fontSize: `max(13px, ${px(17)})` }}
        >
          {meta}
        </span>
      ) : null}
    </div>
  );
}
