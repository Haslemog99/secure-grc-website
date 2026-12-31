import { readdir, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PUBLIC_SCAN_SKIP = new Set([".git", "node_modules", "private", "tests", "dist"]);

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
      if (PUBLIC_SCAN_SKIP.has(entry.name) && dir === ROOT) continue;
      await walk(full, files);
    } else {
      files.push(full);
    }
  }
  return files;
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

await assertNoPrivateOrPremium(ROOT, "");
await assertNoPrivateOrPremium(path.join(ROOT, "dist"), "dist/");

for (const name of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
  const { readFile } = await import("node:fs/promises");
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
