import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  genericRestoreResult,
  restoreConfirmPage,
  restorePage,
  unauthorizedPage,
} from "../lib/paywall/pages.js";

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
  if (clean.startsWith("/api/")) return true;
  if (clean.startsWith("/_vercel/")) return true;
  if (clean.startsWith("/guides/restore")) return true;
  if (clean.startsWith("/guides/premium/")) return true;
  const candidates = [
    path.join(ROOT, clean),
    path.join(ROOT, clean, "index.html"),
    path.join(ROOT, `${clean.replace(/\/$/, "")}.html`),
  ];
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return true;
      if (info.isDirectory()) {
        try {
          await stat(path.join(candidate, "index.html"));
          return true;
        } catch {
          return false;
        }
      }
    } catch {
      // continue
    }
  }
  return false;
}

function collect(html) {
  const hrefs = [...html.matchAll(/(?:href|src|action)="(\/[^"]*)"/g)].map((match) => match[1]);
  return hrefs;
}

test("internal links in public HTML, assets and paywall templates resolve", async () => {
  const files = await walk(ROOT);
  const missing = [];
  const pages = [];
  for (const file of files) {
    pages.push({ name: path.relative(ROOT, file), html: await readFile(file, "utf8") });
  }
  pages.push({ name: "unauthorizedPage", html: unauthorizedPage() });
  pages.push({ name: "restorePage", html: restorePage({ csrf: "token", message: "", unavailable: false }) });
  pages.push({ name: "restoreConfirmPage", html: restoreConfirmPage({ csrf: "token", token: "A".repeat(43) }) });
  pages.push({ name: "genericRestoreResult", html: genericRestoreResult("ok") });

  for (const page of pages) {
    for (const href of collect(page.html)) {
      if (!(await exists(href))) missing.push(`${page.name} -> ${href}`);
    }
  }
  assert.deepEqual(missing, []);
});
