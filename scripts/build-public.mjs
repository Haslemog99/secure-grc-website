import { cp, mkdir, readFile, rm, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { applyBuyState, salesEnabledAtBuild } from "./apply-buy-state.mjs";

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
  "eslint.config.js",
  "eslint.config.mjs",
  "jsconfig.json",
  "tsconfig.json",
]);

async function copyPublic(from, to) {
  const entries = await readdir(from, { withFileTypes: true });
  await mkdir(to, { recursive: true });
  for (const entry of entries) {
    if (SKIP.has(entry.name) || entry.name.startsWith(".env") || entry.name.startsWith("eslint.config.")) continue;
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) await copyPublic(src, dest);
    else await cp(src, dest);
  }
}

await rm(DIST, { recursive: true, force: true });
await copyPublic(ROOT, DIST);

const salesOn = salesEnabledAtBuild();
const guides = [
  "ncsc-pqc-migration-timeline",
  "what-is-a-cbom",
  "cryptographic-inventory-guide",
  "pqc-supplier-questions",
];
for (const slug of guides) {
  const file = path.join(DIST, slug, "index.html");
  const html = await readFile(file, "utf8");
  const priced = html.replace(
    /<span data-price>[^<]*<\/span>/g,
    `<span data-price>${String(process.env.PAYWALL_PRICE_LABEL || "£29").replace(/[<>&]/g, "")}</span>`,
  );
  await writeFile(file, applyBuyState(priced, salesOn));
}

const marker = await stat(DIST);
if (!marker.isDirectory()) throw new Error("dist missing");
console.log("Wrote public static output to dist/");
