import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The TypeScript half of the IPC contract check.
 *
 * M1's UI tests all ran against an in-memory platform double, so every
 * `invoke` argument name was verified by nothing: a wrong key type-checks here
 * and fails at runtime in the real app. This reads the invoke calls straight
 * out of `platform/tauri.ts` and compares them against
 * `desktop/ipc-contract.json`, which `desktop/src-tauri/tests/ipc_contract.rs`
 * checks the Rust side against.
 *
 * Parsing the source rather than importing it is the point: importing would
 * need `@tauri-apps/api` mocked, and a mock is exactly the thing that made the
 * original gap invisible.
 */

// Vitest runs with the cwd at `ui/`, and rewrites `import.meta.url` to
// something `fileURLToPath` will not take.
const source = readFileSync(resolve("src/platform/tauri.ts"), "utf8");
const contract = JSON.parse(
  readFileSync(resolve("../desktop/ipc-contract.json"), "utf8"),
) as { commands: Record<string, string[]> };

/** Every `invoke<…>("name", { a, b })` in the file, as name → argument keys. */
function invokeCalls(text: string): Map<string, string[]> {
  const calls = new Map<string, string[]>();
  const pattern = /invoke<[^>]*>\(\s*"([a-z0-9_]+)"\s*(?:,\s*\{([^}]*)\})?\s*\)/g;

  for (const match of text.matchAll(pattern)) {
    const command = match[1] ?? "";
    const keys = (match[2] ?? "")
      .split(",")
      .map((entry) => (entry.split(":")[0] ?? "").trim())
      .filter((key) => key.length > 0);
    calls.set(command, keys);
  }

  return calls;
}

describe("the Tauri IPC contract", () => {
  const calls = invokeCalls(source);

  it("finds the invoke calls at all", () => {
    // Guards the regex itself: a parser that silently matches nothing would
    // make every assertion below vacuously true.
    expect(calls.size).toBeGreaterThan(20);
    expect(calls.get("get_note")).toEqual(["id"]);
  });

  it("calls exactly the commands the contract declares", () => {
    expect([...calls.keys()].sort()).toEqual(Object.keys(contract.commands).sort());
  });

  it("sends exactly the argument keys the contract declares", () => {
    for (const [command, expected] of Object.entries(contract.commands)) {
      expect([...(calls.get(command) ?? [])].sort(), `arguments for ${command}`).toEqual(
        [...expected].sort(),
      );
    }
  });

  it("uses camelCase keys, which is what Tauri converts to snake_case", () => {
    // The specific mistake this file exists to catch: `note_id` reaches Rust
    // as an argument that does not exist, and the command fails at runtime.
    for (const [command, keys] of calls) {
      for (const key of keys) {
        expect(key, `${command} sends ${key}`).not.toMatch(/_/);
      }
    }
  });
});
