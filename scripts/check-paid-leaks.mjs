import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PUBLIC_SCAN_SKIP = new Set([".git", "node_modules", "private", "tests"]);
const CONTENT_SKIP_DIRS = new Set([".git", "node_modules", "private", "tests", "lib", "api", "scripts"]);
const TEXT_EXT = new Set([".html", ".js", ".mjs", ".css", ".txt", ".xml", ".json", ".md", ".svg"]);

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
      if (PUBLIC_SCAN_SKIP.has(entry.name) && (dir === ROOT || dir === path.join(ROOT, "dist"))) continue;
      if (entry.name === "private" || entry.name === "node_modules" || entry.name === ".git") continue;
      await walk(full, files);
    } else {
      files.push(full);
    }
  }
  return files;
}

function words(text) {
  return String(text)
    .toLowerCase()
    .replace(/<[^>]+>/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function ngramHashes(text, size = 12) {
  const tokens = words(text);
  const hashes = new Set();
  for (let i = 0; i + size <= tokens.length; i += 1) {
    hashes.add(createHash("sha256").update(tokens.slice(i, i + size).join(" ")).digest("hex"));
  }
  return hashes;
}

const errors = [];

async function assertNoPrivateOrPremium(root, label) {
  try {
    await stat(root);
  } catch {
    return;
  }
  const files = await walk(root);
  for (const file of files) {
    const rel = path.relative(root, file);
    const parts = rel.split(path.sep);
    if (parts.includes("private") || parts.includes("premium")) {
      errors.push(`${label}${rel}: private or premium path is public`);
    }
  }
  for (const name of ["README.md", "vercel.json"]) {
    try {
      await stat(path.join(root, name));
      if (label === "dist/") errors.push(`dist/${name}: internal file copied to public output`);
    } catch {
      // absent is correct for dist
    }
  }
}

async function loadFingerprints() {
  const markers = [];
  const hashes = new Set();
  try {
    const raw = JSON.parse(await readFile(path.join(ROOT, "scripts/paid-fingerprints.json"), "utf8"));
    for (const marker of raw.markers || []) markers.push(marker);
    for (const hash of raw.ngrams || []) hashes.add(hash);
  } catch {
    errors.push("scripts/paid-fingerprints.json: missing or unreadable");
  }
  const premiumDir = path.join(ROOT, "private", "premium");
  try {
    for (const name of await readdir(premiumDir)) {
      if (!name.endsWith(".html")) continue;
      const html = await readFile(path.join(premiumDir, name), "utf8");
      for (const hash of ngramHashes(html)) hashes.add(hash);
    }
  } catch {
    // private source may be absent in a planted-leak fixture
  }
  return { markers, hashes };
}

async function walkPublicContent(dir, files = [], root = dir) {
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return files;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (CONTENT_SKIP_DIRS.has(entry.name) && (dir === root || root.endsWith(`${path.sep}dist`) || dir === root)) {
        if (CONTENT_SKIP_DIRS.has(entry.name)) continue;
      }
      if (CONTENT_SKIP_DIRS.has(entry.name)) continue;
      await walkPublicContent(full, files, root);
    } else {
      files.push(full);
    }
  }
  return files;
}

async function scanContents(root, label, fingerprints) {
  try {
    await stat(root);
  } catch {
    return;
  }
  const files = await walkPublicContent(root);
  for (const file of files) {
    const localRel = path.relative(root, file).split(path.sep).join("/");
    if (!TEXT_EXT.has(path.extname(file))) continue;
    const text = await readFile(file, "utf8");
    for (const marker of fingerprints.markers) {
      if (text.includes(marker)) {
        errors.push(`${label}${localRel}: contains premium marker`);
      }
    }
    if (fingerprints.hashes.size) {
      const found = [...ngramHashes(text)].some((hash) => fingerprints.hashes.has(hash));
      if (found) errors.push(`${label}${localRel}: contains premium content fingerprint`);
    }
  }
}

await assertNoPrivateOrPremium(ROOT, "");
await assertNoPrivateOrPremium(path.join(ROOT, "dist"), "dist/");

const fingerprints = await loadFingerprints();
await scanContents(ROOT, "", fingerprints);
await scanContents(path.join(ROOT, "dist"), "dist/", fingerprints);

for (const name of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
  const text = await readFile(path.join(ROOT, name), "utf8");
  if (text.includes("/guides/premium") || text.includes("/private/")) {
    errors.push(`${name}: lists a premium or private path`);
  }
}

if (errors.length) {
  console.error("Premium-content leak check failed:");
  for (const err of errors) console.error(" -", err);
  process.exit(1);
}
console.log("OK: no private or premium files in public paths or dist");
