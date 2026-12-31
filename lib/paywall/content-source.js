import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { get } from "@vercel/blob";
import { isGuideSlug, GUIDE_SLUGS } from "./guides.js";
import { contentSource, expectedLivemode, repoPrivateConfirmed, salesEnabled } from "./config.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BUNDLED_DIR = path.join(ROOT, "private", "premium");
const PLACEHOLDER = "PREMIUM_EDITION_PLACEHOLDER";

let injectedLoader = null;

export function setContentLoaderForTests(loader) {
  injectedLoader = loader;
}

function bundledPath(slug) {
  const file = path.join(BUNDLED_DIR, `${slug}.html`);
  const resolved = path.resolve(file);
  if (!resolved.startsWith(BUNDLED_DIR + path.sep)) {
    throw new Error("invalid_slug");
  }
  return resolved;
}

async function loadBundled(slug) {
  if (!repoPrivateConfirmed()) throw new Error("repo_not_private");
  return readFile(bundledPath(slug), "utf8");
}

async function loadBlob(slug) {
  const result = await get(`premium/${slug}.html`, {
    access: "private",
    token: process.env.BLOB_READ_WRITE_TOKEN,
    useCache: false,
  });
  if (!result || result.statusCode !== 200 || !result.stream) {
    throw new Error("blob_missing");
  }
  const chunks = [];
  for await (const chunk of result.stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

export async function loadGuideHtml(slug) {
  if (!isGuideSlug(slug)) {
    const err = new Error("unknown_slug");
    err.code = "unknown_slug";
    throw err;
  }
  if (injectedLoader) return injectedLoader(slug);
  const source = contentSource();
  if (source === "bundled") return loadBundled(slug);
  if (source === "blob") return loadBlob(slug);
  throw new Error("content_source_invalid");
}

function looksUnfinished(html) {
  const text = String(html || "");
  return (
    text.includes(PLACEHOLDER) ||
    text.includes("Premium edition content coming soon.") ||
    text.length < 1500
  );
}

export async function premiumStillPlaceholder() {
  if (injectedLoader) {
    const html = await injectedLoader(GUIDE_SLUGS[0]);
    return looksUnfinished(html);
  }
  for (const slug of GUIDE_SLUGS) {
    const html = await loadGuideHtml(slug);
    if (looksUnfinished(html)) return true;
  }
  return false;
}

export async function salesBlockedByPlaceholder() {
  if (!salesEnabled() || !expectedLivemode()) return false;
  return premiumStillPlaceholder();
}
