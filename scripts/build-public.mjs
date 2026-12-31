import { cp, mkdir, rm, readdir, stat } from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const DIST = path.join(ROOT, "dist");
const SKIP = new Set([
  ".git",
  "node_modules",
  "dist",
  "private",
  "lib",
  "api",
  "tests",
  "scripts",
  "proxy.js",
  "package.json",
  "package-lock.json",
  ".env",
  ".env.example",
  ".env.local",
  ".gitignore",
  ".vercel",
  "README.md",
  "vercel.json",
  ".github",
]);

async function copyPublic(from, to) {
  const entries = await readdir(from, { withFileTypes: true });
  await mkdir(to, { recursive: true });
  for (const entry of entries) {
    if (SKIP.has(entry.name) || entry.name.startsWith(".env")) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) await copyPublic(src, dest);
    else await cp(src, dest);
  }
}

await rm(DIST, { recursive: true, force: true });
await copyPublic(ROOT, DIST);
const marker = await stat(DIST);
if (!marker.isDirectory()) throw new Error("dist missing");
console.log("Wrote public static output to dist/");
