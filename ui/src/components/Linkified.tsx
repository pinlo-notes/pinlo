import { splitColors } from "../lib/colorCodes";
import { splitLinks } from "../lib/links";
import { platform } from "../platform";

/** Opens a link from a note outside Pinlo: the default browser. */
export function openLink(href: string): void {
  void platform().then((host) => host.openUrl(href)).catch(() => undefined);
}

/**
 * Plain note text with its web addresses as links: a click
 * opens the browser, never Pinlo's own window, and does not reach the card
 * or overlay around it.
 */
export default function Linkified({ text }: { text: string }) {
  return (
    <>
      {splitLinks(text).map((part, index) =>
        part.href ? (
          <a
            key={index}
            href={part.href}
            title={part.href}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openLink(part.href!);
            }}
            className="pinlo-note-link underline underline-offset-2"
          >
            {part.text}
          </a>
        ) : (
          <ColorText key={index} text={part.text} />
        ),
      )}
    </>
  );
}

/**
 * Text with its colour codes shown beside a swatch of the colour (the mood
 * board): `#E8924A` reads as a palette entry.
 */
export function ColorText({ text }: { text: string }) {
  return (
    <span>
      {splitColors(text).map((part, index) =>
        part.hex ? (
          <span key={index} className="pinlo-hex">
            <span aria-hidden="true" className="pinlo-swatch" style={{ background: part.hex }} />
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </span>
  );
}
