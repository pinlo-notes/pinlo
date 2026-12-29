import { useEffect, useState } from "react";

/**
 * The narrow window, one breakpoint on the window's width for every page.
 * Your Notes: below ~900 px the sidebar becomes a
 * row of filter chips, "+ New" moves beside the title, the toolbar drops
 * Group and Hide desktop notes, and the grid becomes a wheel of cards per
 * section. Settings: the section index goes and the panel runs edge
 * to edge.
 */
export const NARROW_BELOW = 900;

export function isNarrow(windowWidth: number): boolean {
  return windowWidth < NARROW_BELOW;
}

/** Whether the window is narrow now, kept up to date as it is resized. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => isNarrow(window.innerWidth));
  useEffect(() => {
    const update = () => setNarrow(isNarrow(window.innerWidth));
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return narrow;
}
