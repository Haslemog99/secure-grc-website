import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SKIP = new Set([".git", "node_modules", "private", "dist", "tests"]);

async function walk(dir, files = []) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, files);
    else if (entry.name.endsWith(".html")) files.push(full);
  }
  return files;
}

async function exists(rel) {
  const clean = rel.split("#")[0].split("?")[0];
  if (!clean || clean === "/") return true;
  const candidates = [
    path.join(ROOT, clean),
    path.join(ROOT, clean, "index.html"),
    path.join(ROOT, `${clean.replace(/\/$/, "")}.html`),
  ];
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile() || info.isDirectory()) return true;
    } catch {
      // continue
    }
  }
  if (clean.startsWith("/guides/restore")) return true;
  if (clean.startsWith("/guides/premium/")) return true;
  if (clean.startsWith("/api/")) return true;
  if (clean.startsWith("/assets/")) return true;
  return false;
}

test("internal links in public HTML resolve", async () => {
  const files = await walk(ROOT);
  const missing = [];
  for (const file of files) {
    const html = await readFile(file, "utf8");
    for (const match of html.matchAll(/href="(\/[^"]*)"/g)) {
      const href = match[1];
      if (!(await exists(href))) missing.push(`${path.relative(ROOT, file)} -> ${href}`);
    }
  }
  assert.deepEqual(missing, []);
});
