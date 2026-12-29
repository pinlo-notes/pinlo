/**
 * Proof that the rich editor is not in the initial bundle.
 *
 * The plan lists the rich editor's bundle size as a project risk and answers it with
 * "lazy-load it; simple notes never pay for the editor". That answer is one
 * accidental `import RichEditor from "./RichEditor"` away from being false,
 * and nothing would visibly break when it happened — the app would keep
 * working, just several hundred kilobytes heavier on every cold start.
 *
 * So it is measured. This builds the app for real and inspects the output:
 * the entry chunk's transitive *static* import closure must contain no
 * CodeMirror, and the RichEditor chunk must be reachable only as a dynamic
 * import. The second assertion is what stops the first from passing
 * vacuously — if the marker stopped matching, or the editor were deleted, the
 * positive control fails and says so.
 */

import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

interface ManifestChunk {
  file: string;
  src?: string;
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
}

type Manifest = Record<string, ManifestChunk>;

/**
 * Built somewhere of its own so a run of this never clobbers `dist/`, and per
 * process so two suites running at once do not delete each other's build.
 */
const OUT_DIR = `.bundle-check-${process.pid}`;
const ROOT = resolve(import.meta.dirname, "../..");
const ENTRY = "index.html";
const LAZY_MODULE = "src/components/RichEditor.tsx";

/**
 * A class name @codemirror/view puts on the editor's DOM node, so it survives
 * minification as a string literal. Module paths and identifiers do not.
 * (F1.2 replaced Tiptap/ProseMirror with CodeMirror 6; the rule is the same.)
 */
const EDITOR_MARKER = /cm-content/;

let manifest: Manifest;

/** Walks a set of manifest keys through `follow`, returning every key reached. */
function closure(start: string[], follow: (chunk: ManifestChunk) => string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...start];

  while (queue.length > 0) {
    const key = queue.pop();
    if (key === undefined || seen.has(key)) continue;
    seen.add(key);

    const chunk = manifest[key];
    if (chunk) queue.push(...follow(chunk));
  }

  return seen;
}

function contentsOf(keys: Iterable<string>): { key: string; file: string; source: string }[] {
  const out: { key: string; file: string; source: string }[] = [];
  for (const key of keys) {
    const chunk = manifest[key];
    if (!chunk) continue;
    const path = join(ROOT, OUT_DIR, chunk.file);
    if (!existsSync(path)) continue;
    out.push({ key, file: chunk.file, source: readFileSync(path, "utf8") });
  }
  return out;
}

beforeAll(async () => {
  await build({
    root: ROOT,
    logLevel: "warn",
    build: { outDir: OUT_DIR, emptyOutDir: true, manifest: true },
  });

  const manifestPath = join(ROOT, OUT_DIR, ".vite", "manifest.json");
  manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
}, 300_000);

afterAll(() => {
  rmSync(join(ROOT, OUT_DIR), { recursive: true, force: true });
});

describe("initial bundle", () => {
  it("loads the main window without pulling in the rich editor", () => {
    const entry = manifest[ENTRY];
    expect(entry, `no "${ENTRY}" entry in the build manifest`).toBeDefined();

    const eager = closure([ENTRY], (chunk) => chunk.imports ?? []);
    const offenders = contentsOf(eager)
      .filter((chunk) => EDITOR_MARKER.test(chunk.source))
      .map((chunk) => `${chunk.key} → ${chunk.file}`);

    expect(
      offenders,
      "the editor reached the entry chunk — something imports RichEditor statically",
    ).toEqual([]);
  });

  it("reaches the rich editor only through a dynamic import", () => {
    const eager = closure([ENTRY], (chunk) => chunk.imports ?? []);

    const dynamic = [...eager].flatMap((key) => manifest[key]?.dynamicImports ?? []);
    expect(
      dynamic,
      "RichEditor is not a dynamic import of anything in the entry closure",
    ).toContain(LAZY_MODULE);
  });

  it("still finds the editor in its own chunk", () => {
    // The positive control. Without it, a marker that quietly stopped matching
    // would make the first test pass for the wrong reason.
    const lazy = closure([LAZY_MODULE], (chunk) => chunk.imports ?? []);
    const found = contentsOf(lazy).some((chunk) => EDITOR_MARKER.test(chunk.source));

    expect(found, "no chunk in the RichEditor closure looks like the editor").toBe(true);
  });
});
