import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import ExportNoteDialog from "./components/ExportNoteDialog";

import App from "./App";
import FocusView from "./components/FocusView";
import GuideLight from "./components/guide/GuideLight";
import GuideWindow from "./components/guide/GuideWindow";
import NewNoteWindow from "./components/NewNoteWindow";
import PageBoundary from "./components/PageBoundary";
import { installContextMenuGuard } from "./components/PageMenu";
import { installTheme } from "./store/theme";
import "./index.css";

const root = document.getElementById("root");
if (!root) throw new Error("index.html is missing #root");

// Before the first render, so nothing flashes from dark to light.
installTheme();
// No webview menu (Back, Refresh, Print…) in any window.
installContextMenuGuard();
// A file dropped on a window is never opened in its place: with
// the shell's drop handler off, the page has to refuse it itself. The note
// form takes the pictures it is given.
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
}

/**
 * One document, four window roles.
 *
 * A focus-mode window is the same `index.html` with `?focus=<monitor>` on
 * it, and the New note window `?compose=1` (Ctrl Shift Alt N, the
 * Drawer's New note, a square's note over the desktop since F1.8), and the
 * guide's card `?guide=1`, rather than more Vite entry points. All four share the editor, the store seam and
 * every chunk the bundler has already split, so a separate HTML file would
 * mean a separate copy of all of it for the sake of one component.
 */
const params = new URLSearchParams(window.location.search);
const focusMonitor = params.get("focus");
const compose = params.has("compose");
const guide = params.has("guide");

// Focus mode is transparent (a dimmed backdrop the page itself
// paints, over a webview with no chrome) — the class is set before the first
// render so nothing flashes an opaque background first.
if (focusMonitor !== null) {
  document.documentElement.classList.add("pinlo-focus-route");
}
// The New note window too: the form over a dimmed screen.
if (compose) {
  document.documentElement.classList.add("pinlo-paper-route");
}

// And the guide's card, which draws its own corners and shadow.
if (guide) {
  document.documentElement.classList.add("pinlo-guide-route");
}

createRoot(root).render(
  <StrictMode>
    <ExportNoteDialog />
    {focusMonitor !== null ? (
      <PageBoundary what="The focus board">
        <FocusView monitor={Number(focusMonitor)} />
        <GuideLight />
      </PageBoundary>
    ) : compose ? (
      <PageBoundary what="The New note window">
        <NewNoteWindow params={params} />
      </PageBoundary>
    ) : guide ? (
      <PageBoundary what="The guide">
        <GuideWindow />
      </PageBoundary>
    ) : (
      <>
        <App />
        <GuideLight own />
      </>
    )}
  </StrictMode>,
);
