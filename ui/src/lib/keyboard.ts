/**
 * True when a global shortcut (`N`, `/`, arrow keys, …) would collide with
 * ordinary typing — the standard escape hatch so none of them steal a
 * literal character from a note's title, body or any other text field.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}
