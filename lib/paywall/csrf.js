import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { CSRF_COOKIE } from "./guides.js";
import { allowedOrigins, csrfSecret } from "./config.js";
import { parseCookies } from "./http.js";

function sign(nonce) {
  return createHmac("sha256", csrfSecret()).update(nonce).digest("base64url");
}

export function issueCsrf() {
  const nonce = randomBytes(24).toString("base64url");
  return `${nonce}.${sign(nonce)}`;
}

export function csrfValid(token) {
  if (!token || typeof token !== "string" || !csrfSecret()) return false;
  const [nonce, mac] = token.split(".");
  if (!nonce || !mac) return false;
  const expected = Buffer.from(sign(nonce));
  let actual;
  try {
    actual = Buffer.from(mac);
  } catch {
    return false;
  }
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function requestOrigin(request) {
  const origin = request.headers.get("origin");
  if (origin) return origin;
  const referer = request.headers.get("referer");
  if (!referer) return "";
  try {
    return new URL(referer).origin;
  } catch {
    return "";
  }
}

export function originAllowed(request) {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = requestOrigin(request);
  if (!origin || origin === "null") return false;
  return allowedOrigins().has(origin);
}

function tokensMatch(cookieToken, formToken) {
  if (!csrfValid(cookieToken) || !csrfValid(formToken)) return false;
  const a = Buffer.from(cookieToken);
  const b = Buffer.from(formToken);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function checkCsrf(request, formToken) {
  if (!originAllowed(request)) return false;
  const cookies = parseCookies(request.headers.get("cookie"));
  return tokensMatch(cookies[CSRF_COOKIE], formToken);
}

export function checkCheckoutCsrf(request, formToken) {
  if (!originAllowed(request)) return false;
  if (!formToken) return true;
  const cookies = parseCookies(request.headers.get("cookie"));
  return tokensMatch(cookies[CSRF_COOKIE], formToken);
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
