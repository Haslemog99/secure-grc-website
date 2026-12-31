export const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

export const GATED_HEADERS = {
  ...NO_STORE_HEADERS,
  "X-Robots-Tag": "noindex, nofollow",
};

export function htmlResponse(status, body, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...GATED_HEADERS,
      ...extraHeaders,
    },
  });
}

export function jsonResponse(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...GATED_HEADERS,
      ...extraHeaders,
    },
  });
}

export function redirectResponse(location, extraHeaders = {}) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      ...GATED_HEADERS,
      ...extraHeaders,
    },
  });
}

export function unavailableResponse() {
  return htmlResponse(
    503,
    `<!DOCTYPE html><html lang="en-GB"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Temporarily unavailable | SecureGRC.io</title><meta name="robots" content="noindex, nofollow"><link rel="stylesheet" href="/assets/site.css"></head><body><main class="page"><div class="narrow missing"><h1>Temporarily unavailable</h1><p class="lede">The paid guides cannot be served right now. Please try again later. The rest of the site is unaffected.</p><div class="actions"><a class="btn" href="/">Go to the homepage</a></div></div></main></body></html>`,
  );
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = value;
  }
  return out;
}

export function cookieHeader(name, value, { maxAge, httpOnly = true } = {}) {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "Secure",
    "SameSite=Lax",
  ];
  if (httpOnly) parts.push("HttpOnly");
  if (typeof maxAge === "number") parts.push(`Max-Age=${maxAge}`);
  return parts.join("; ");
}

export function clearCookieHeader(name) {
  return `${name}=; Path=/; Secure; SameSite=Lax; HttpOnly; Max-Age=0`;
}

export async function readBody(request, limit = 4096) {
  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length > limit) {
    const err = new Error("payload_too_large");
    err.status = 413;
    throw err;
  }
  return buf;
}

export function clientIp(request) {
  const forwarded = request.headers.get("x-forwarded-for");
  const raw = (forwarded ? forwarded.split(",")[0] : request.headers.get("x-real-ip") || "0.0.0.0").trim();
  if (raw.includes(":")) {
    const parts = raw.split(":");
    return parts.slice(0, 4).join(":") + "::/64";
  }
  return raw;
}

export function logSafe(message) {
  console.error(message);
}
