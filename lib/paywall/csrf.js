import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { CSRF_COOKIE } from "./guides.js";
import { canonicalOrigin, csrfSecret } from "./config.js";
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

export function originAllowed(request) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return origin === canonicalOrigin();
}

export function checkCsrf(request, formToken) {
  if (!originAllowed(request)) return false;
  const cookies = parseCookies(request.headers.get("cookie"));
  const cookieToken = cookies[CSRF_COOKIE];
  if (!csrfValid(cookieToken) || !csrfValid(formToken)) return false;
  const a = Buffer.from(cookieToken);
  const b = Buffer.from(formToken);
  return a.length === b.length && timingSafeEqual(a, b);
}
