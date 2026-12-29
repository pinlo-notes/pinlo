import { complexBody } from "../lib/checklist";
import { markdownInkVars, paperVar } from "../lib/colors";
import { renderMarkdown } from "../lib/markdown";
import type { Note } from "../types";

/** How far the thumbnail is zoomed out from the View overlay's own rendering. */
export const THUMB_SCALE = 0.6;

/**
 * A Complex note on a card, as a zoomed-out picture of the note itself
 * (the raw "## Agenda **Home**" text read as a mess).
 *
 * The body is rendered exactly as the View overlay renders it — headings,
 * lists, tasks, callouts — at `fontSize`, then scaled down by THUMB_SCALE, so
 * it is the same layout in miniature rather than a re-flowed summary. It
 * shows the top of the note only; a fade from the paper over the lower half
 * says there is more. Purely a picture: no pointer events, nothing focusable.
 */
export default function MarkdownThumb({
  note,
  fontSize,
  fade = true,
  edgeFade = false,
}: {
  note: Note;
  /** The type size it is drawn at before scaling (the View overlay's body size). */
  fontSize: string;
  fade?: boolean;
  /**
   * Paper over the last few pixels: headings and paragraphs keep
   * different line heights, so no single line rounds the box to whole lines;
   * this keeps the box's edge from showing a line cut through.
   */
  edgeFade?: boolean;
}) {
  return (
    // Inert as well as hidden: the rendered links and task boxes are
    // focusable, and Tab stopped on them in every card.
    <div aria-hidden="true" inert className="pointer-events-none relative min-h-0 flex-1 overflow-hidden">
      <div
        className="pinlo-prose pinlo-thumb"
        style={{
          ...markdownInkVars(note.color),
          color: "var(--lp-body)",
          width: `${100 / THUMB_SCALE}%`,
          transform: `scale(${THUMB_SCALE})`,
          transformOrigin: "top left",
          fontSize,
          lineHeight: 1.6,
        }}
        // renderMarkdown never emits raw HTML from the note (lib/markdown.ts).
        dangerouslySetInnerHTML={{ __html: renderMarkdown(complexBody(note)) }}
      />
      {edgeFade && (
        <div className="absolute inset-x-0 bottom-0" style={{ height: 14, background: paperVar(note.color) }} />
      )}
      {fade && (
        <div
          className="absolute inset-x-0 bottom-0"
          style={{
            height: "60%",
            background: `linear-gradient(to bottom, transparent 0%, ${paperVar(note.color)} 92%)`,
          }}
        />
      )}
    </div>
  );
}
