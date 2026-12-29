/**
 * A real `prefers-reduced-motion` read for the JS-driven half of a motion
 * effect (Your Notes' wheel step, `NotesWheels`), where the timing is
 * computed at runtime and there is no declarative CSS animation to gate with
 * Tailwind's `motion-reduce:`/`motion-safe:` variants. Every purely-CSS
 * animation in this app uses those variants instead, which compile to a real
 * `@media (prefers-reduced-motion: reduce)` rule — this function exists only
 * for the one path that CSS alone cannot cover.
 */
export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}
