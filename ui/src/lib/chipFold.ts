/**
 * How many chips, of these measured widths, fit whole in a row `room` px
 * wide with `gap` between them, keeping room for a "+N" chip (`more` px)
 * when some are left over (NoteTagPicker's fold). Nothing
 * is ever cut through. An unmeasured row (all zeros) shows every chip.
 */
export function chipsThatFit(widths: readonly number[], room: number, gap: number, more: number): number {
  if (room === 0 || widths.every((width) => width === 0)) return widths.length;
  let used = 0;
  let fits = 0;
  for (let i = 0; i < widths.length; i++) {
    const next = used + (i > 0 ? gap : 0) + widths[i]!;
    const rest = widths.length - (i + 1);
    if (next + (rest > 0 ? gap + more : 0) > room) break;
    used = next;
    fits = i + 1;
  }
  return fits;
}
