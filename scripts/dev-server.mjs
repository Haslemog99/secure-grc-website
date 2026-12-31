import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { handlePaywallRequest } from "../lib/paywall/app.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PORT = Number(process.env.PORT || 4173);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

async function readRequest(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === "string") headers.set(key, value);
  }
  const url = `http://${req.headers.host || "127.0.0.1"}${req.url}`;
  return new Request(url, {
    method: req.method,
    headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
  });
}

async function send(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    if (key === "set-cookie") res.appendHeader("Set-Cookie", value);
    else res.setHeader(key, value);
  });
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function serveStatic(urlPath, res) {
  let rel = decodeURIComponent(urlPath.split("?")[0]);
  if (rel.endsWith("/")) rel += "index.html";
  if (rel === "/") rel = "/index.html";
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT) || file.includes(`${path.sep}private${path.sep}`)) {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error("not file");
    const data = await readFile(file);
    res.statusCode = 200;
    res.setHeader("Content-Type", TYPES[path.extname(file)] || "application/octet-stream");
    res.end(data);
  } catch {
    const fallback = path.join(ROOT, "404.html");
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(await readFile(fallback));
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const request = await readRequest(req);
    const handled = await handlePaywallRequest(request);
    if (handled) {
      await send(res, handled);
      return;
    }
    await serveStatic(req.url || "/", res);
  } catch {
    res.statusCode = 503;
    res.setHeader("Cache-Control", "private, no-store");
    res.end("Temporarily unavailable");
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`SecureGRC dev server on http://127.0.0.1:${PORT}`);
});
