import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const fingerprints = JSON.parse(
  await readFile(path.join(ROOT, "scripts/paid-fingerprints.json"), "utf8"),
);
const MARKERS = fingerprints.markers || [];
const PUBLIC_SCAN_SKIP = new Set([".git", "node_modules", "private", "tests"]);

async function walk(dir, files = []) {
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (PUBLIC_SCAN_SKIP.has(entry.name)) continue;
      await walk(full, files);
    } else {
      files.push(full);
    }
  }
  return files;
}

function isText(file) {
  return /\.(html|txt|xml|json|js|css|md|map)$/i.test(file);
}

const errors = [];
const roots = [ROOT];
try {
  await stat(path.join(ROOT, "dist"));
  roots.push(path.join(ROOT, "dist"));
} catch {
  // dist is optional until build
}

for (const root of roots) {
  const files = await walk(root);
  for (const file of files) {
    const rel = path.relative(root, file);
    if (rel.split(path.sep).includes("premium") && root.endsWith("dist")) {
      errors.push(`${rel}: premium path present in public static output`);
    }
    if (!isText(file)) continue;
    if (rel === path.join("scripts", "paid-fingerprints.json")) continue;
    if (rel === path.join("scripts", "check-paid-leaks.mjs")) continue;
    const text = await readFile(file, "utf8");
    for (const marker of MARKERS) {
      if (text.includes(marker)) errors.push(`${rel}: premium marker matched`);
    }
  }
}

for (const name of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
  const text = await readFile(path.join(ROOT, name), "utf8");
  if (text.includes("/guides/premium")) {
    errors.push(`${name}: lists a premium path`);
  }
}

if (errors.length) {
  console.error("Premium-content leak check failed:");
  for (const err of errors) console.error(" -", err);
  process.exit(1);
}
console.log("OK: no premium guide bodies or premium markers in public files");
