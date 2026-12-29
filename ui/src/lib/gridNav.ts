export type Direction = "up" | "down" | "left" | "right";

export interface SpatialItem {
  id: string;
  rect: { left: number; top: number; width: number; height: number };
}

/**
 * Arrow-key navigation between `PaperNote` cards
 * ("arrows move between notes"). The board is a CSS grid with a column count
 * that changes with the window width (`repeat(auto-fill, minmax(...))`), so
 * there is no fixed row/column index to walk — this instead picks whichever
 * card the arrow key's direction actually points at, using each card's own
 * rendered position.
 *
 * Candidates strictly on the wrong side of `fromId` (behind the direction of
 * travel) are excluded, then the remaining ones are scored by distance in
 * the direction pressed plus a heavier penalty for drifting off-axis — the
 * usual spatial-navigation trade-off, tuned so pressing Down lands on the
 * card below rather than one three rows down but perfectly x-aligned.
 */
export function nextInDirection(items: SpatialItem[], fromId: string, direction: Direction): string | null {
  const from = items.find((item) => item.id === fromId);
  if (!from) return null;

  const fromCenter = {
    x: from.rect.left + from.rect.width / 2,
    y: from.rect.top + from.rect.height / 2,
  };

  let best: { id: string; score: number } | null = null;
  for (const item of items) {
    if (item.id === fromId) continue;
    const center = { x: item.rect.left + item.rect.width / 2, y: item.rect.top + item.rect.height / 2 };
    const dx = center.x - fromCenter.x;
    const dy = center.y - fromCenter.y;

    let primary: number;
    let secondary: number;
    switch (direction) {
      case "right":
        if (dx <= 0) continue;
        primary = dx;
        secondary = Math.abs(dy);
        break;
      case "left":
        if (dx >= 0) continue;
        primary = -dx;
        secondary = Math.abs(dy);
        break;
      case "down":
        if (dy <= 0) continue;
        primary = dy;
        secondary = Math.abs(dx);
        break;
      case "up":
        if (dy >= 0) continue;
        primary = -dy;
        secondary = Math.abs(dx);
        break;
    }

    const score = primary + secondary * 2;
    if (!best || score < best.score) best = { id: item.id, score };
  }
  return best?.id ?? null;
}
