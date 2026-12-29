/**
 * The Complex form's editor, fetched on demand: `import()` keeps CodeMirror
 * out of the initial chunk, so a simple note never pays for it
 * (src/lib/bundle.test.ts holds the line).
 *
 * Once fetched it is kept here, and ComplexForm draws it straight away
 * rather than through `lazy`, which shows its fallback for at least a tick
 * on its first draw, and React then holds that fallback some 300 ms. The
 * floating New note window starts the fetch as its Simple → Complex switch
 * begins and shows Complex once it is in, so the form appears whole, not
 * with "Loading editor…" for a moment.
 */
type RichEditorModule = typeof import("../components/RichEditor");

let loaded: RichEditorModule | null = null;

export function loadRichEditor(): Promise<RichEditorModule> {
  return import("../components/RichEditor").then((module) => (loaded = module));
}

/** The editor, if it has been fetched. */
export function loadedRichEditor(): RichEditorModule["default"] | null {
  return loaded?.default ?? null;
}
