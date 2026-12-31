import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { get } from "@vercel/blob";
import { isGuideSlug } from "./guides.js";
import { contentSource } from "./config.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BUNDLED_DIR = path.join(ROOT, "private", "premium");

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
