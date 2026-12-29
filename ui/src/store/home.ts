import { create } from "zustand";

/**
 * Which of Home's states is showing.
 *
 * Minimized is the composer and the Recent sheet peeking up; Expanded is the
 * sheet slid up to fill the window — search, Recent, reminders and the rest.
 * Minimized stays mounted underneath Expanded, so a half-written composer
 * note survives a trip up and back.
 *
 * `searchRequest` is a counter rather than a flag: Ctrl F bumps it, the
 * search bar focuses itself whenever it changes, and a second Ctrl F while
 * already expanded focuses it again.
 */
interface HomeState {
  expanded: boolean;
  searchRequest: number;
  expand: () => void;
  collapse: () => void;
  /** Ctrl F: open Expanded if needed and put the cursor in its search bar. */
  focusSearch: () => void;
}

export const useHome = create<HomeState>((set) => ({
  expanded: false,
  searchRequest: 0,
  expand: () => set({ expanded: true }),
  collapse: () => set({ expanded: false }),
  focusSearch: () => set((state) => ({ expanded: true, searchRequest: state.searchRequest + 1 })),
}));
