import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { COOKIE_NAME, PAID_SCOPE } from "./guides.js";
import { parseCookies } from "./http.js";
import { cookieKid, cookieTtlSeconds } from "./config.js";

const MAX_TOKEN_LENGTH = 2048;

function b64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

function hmac(secret, body) {
  return createHmac("sha256", secret).update(body).digest();
}

function keys() {
  const list = [
    {
      kid: cookieKid(),
      secret: process.env.PAYWALL_COOKIE_SECRET,
    },
  ];
  if (process.env.PAYWALL_COOKIE_KID_PREVIOUS && process.env.PAYWALL_COOKIE_SECRET_PREVIOUS) {
    list.push({
      kid: process.env.PAYWALL_COOKIE_KID_PREVIOUS,
      secret: process.env.PAYWALL_COOKIE_SECRET_PREVIOUS,
    });
  }
  return list.filter((item) => item.kid && item.secret);
}

export function signAccessCookie(claims) {
  const current = keys()[0];
  const now = Math.floor(Date.now() / 1000);
  const ttl = cookieTtlSeconds();
  let exp = now + ttl;
  if (typeof claims.accessExp === "number") {
    exp = Math.min(exp, claims.accessExp);
  }
  const payload = {
    v: 1,
    kid: current.kid,
    sid: claims.sid,
    scope: PAID_SCOPE,
    eid: claims.eid,
    iat: now,
    exp,
  };
  const body = b64url(JSON.stringify(payload));
  const mac = b64url(hmac(current.secret, body));
  return { token: `${body}.${mac}`, maxAge: Math.max(exp - now, 0), payload };
}

export function verifyAccessCookie(token) {
  if (!token || typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, macPart] = parts;
  if (!body || !macPart) return null;
  let actual;
  try {
    actual = Buffer.from(macPart, "base64url");
  } catch {
    return null;
  }
  let matched = null;
  for (const key of keys()) {
    const expected = hmac(key.secret, body);
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) {
      matched = key;
      break;
    }
  }
  if (!matched) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!payload || payload.v !== 1) return null;
  if (payload.kid !== matched.kid) return null;
  if (payload.scope !== PAID_SCOPE) return null;
  if (typeof payload.iat !== "number" || typeof payload.exp !== "number") return null;
  if (typeof payload.sid !== "string" || typeof payload.eid !== "string") return null;
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp <= now) return null;
  if (payload.iat > now + 60) return null;
  return payload;
}

export function readAccessCookie(request) {
  const cookies = parseCookies(request.headers.get("cookie"));
  return verifyAccessCookie(cookies[COOKIE_NAME]);
}

export function randomId(bytes = 16) {
  return randomBytes(bytes).toString("base64url");
}
