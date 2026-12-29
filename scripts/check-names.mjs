// Fails if Pinlo's old codename is anywhere in the repository: in a file's
// text or its path. The ordinary English phrases below are allowed.
// Run from anywhere: `node scripts/check-names.mjs`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const word = ["gl", "ance"].join(""); // so this file passes its own check
const allowed = new RegExp(`\\b(?:at a ${word}|a ${word} at)\\b`, "gi");
const banned = new RegExp(word, "i");

const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
if (files.length === 0) throw new Error("git lists no files here");

const found = [];
for (const file of files) {
  if (banned.test(file)) found.push(`${file} (its name)`);
  const text = readFileSync(resolve(root, file), "latin1");
  text.split("\n").forEach((line, i) => {
    if (banned.test(line.replace(allowed, ""))) found.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
}

if (found.length > 0) {
  console.error(`The old codename is back in ${found.length} place(s):\n${found.join("\n")}`);
  process.exit(1);
}
console.log(`${files.length} files checked: only Pinlo.`);
