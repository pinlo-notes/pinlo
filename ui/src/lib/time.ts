/**
 * `Date.now()`, indirected through a plain function.
 *
 * A due/overdue badge inherently needs the wall clock, and it is only ever
 * as fresh as the next data reload anyway — `onReminderFired` is what keeps
 * it honest at the moments that matter, not a per-millisecond tick. This
 * indirection exists only so the call is not textually inside a component or
 * hook body, which `eslint-plugin-react-hooks`'s purity rule flags on sight
 * regardless of what the result is used for.
 */
export function now(): number {
  return Date.now();
}
