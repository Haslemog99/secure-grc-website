import { hkdfSync } from "node:crypto";

function present(name) {
  const value = process.env[name];
  return typeof value === "string" && value.trim() !== "";
}

function envOr(name, fallback) {
  return present(name) ? process.env[name].trim() : fallback;
}

export const CONSENT_VERSION = "ccr-2013-v1";
export const CONSENT_WORDING =
  "I agree to immediate access to the premium guides and acknowledge that I lose the 14-day cancellation right once that access is supplied.";

export function contentSource() {
  return envOr("PAYWALL_CONTENT_SOURCE", "bundled");
}

export function canonicalOrigin() {
  return envOr("PAYWALL_CANONICAL_ORIGIN", "https://www.securegrc.io").replace(/\/$/, "");
}

export function publicOrigin() {
  if (process.env.VERCEL_ENV === "preview") {
    const host = process.env.VERCEL_URL || process.env.VERCEL_BRANCH_URL;
    if (host) return `https://${host.replace(/^https?:\/\//, "")}`;
  }
  return canonicalOrigin();
}

export function expectedLivemode() {
  return envOr("PAYWALL_STRIPE_LIVEMODE", "false") === "true";
}

export function cookieKid() {
  return envOr("PAYWALL_COOKIE_KID", "k1");
}

export function salesEnabled() {
  return envOr("PAYWALL_SALES_ENABLED", "false") === "true";
}

export function priceLabel() {
  return envOr("PAYWALL_PRICE_LABEL", "£29");
}

export function expectedAmount() {
  const raw = envOr("PAYWALL_EXPECTED_AMOUNT", "2900");
  const amount = Number(raw);
  return Number.isFinite(amount) ? amount : 2900;
}

export function expectedCurrency() {
  return "gbp";
}

export function repoPrivateConfirmed() {
  return envOr("PAYWALL_REPO_PRIVATE_CONFIRMED", "false") === "true";
}

export function csrfSecret() {
  if (present("PAYWALL_CSRF_SECRET") && process.env.PAYWALL_CSRF_SECRET.length >= 32) {
    return process.env.PAYWALL_CSRF_SECRET;
  }
  if (present("PAYWALL_COOKIE_SECRET") && process.env.PAYWALL_COOKIE_SECRET.length >= 32) {
    return Buffer.from(
      hkdfSync("sha256", process.env.PAYWALL_COOKIE_SECRET, "securegrc-paywall", "securegrc/paywall/csrf/v1", 32),
    ).toString("hex");
  }
  return "";
}

export function rateLimitKeySecret() {
  if (present("PAYWALL_RATE_LIMIT_SECRET") && process.env.PAYWALL_RATE_LIMIT_SECRET.length >= 32) {
    return process.env.PAYWALL_RATE_LIMIT_SECRET;
  }
  if (present("PAYWALL_COOKIE_SECRET") && process.env.PAYWALL_COOKIE_SECRET.length >= 32) {
    return Buffer.from(
      hkdfSync("sha256", process.env.PAYWALL_COOKIE_SECRET, "securegrc-paywall", "securegrc/paywall/ratelimit/v1", 32),
    ).toString("hex");
  }
  return "";
}

export function allowedPriceIds() {
  const ids = new Set();
  if (present("STRIPE_PRICE_ID")) ids.add(process.env.STRIPE_PRICE_ID.trim());
  for (const id of envOr("PAYWALL_ALLOWED_PRICE_IDS", "").split(",")) {
    const trimmed = id.trim();
    if (trimmed) ids.add(trimmed);
  }
  return ids;
}

export function stripeGraceSeconds() {
  const raw = envOr("PAYWALL_STRIPE_GRACE_HOURS", "24");
  const hours = Number(raw);
  if (!Number.isFinite(hours) || hours < 0) return 24 * 3600;
  if (hours > 72) {
    console.error("paywall_stripe_grace_hours_clamped");
    return 72 * 3600;
  }
  return Math.floor(hours * 3600);
}

export function accessDays() {
  const raw = envOr("PAYWALL_ACCESS_DAYS", "365").toLowerCase();
  if (raw === "0" || raw === "lifetime") return null;
  const days = Number(raw);
  if (!Number.isFinite(days) || days < 0) return 365;
  if (days === 0) return null;
  return days;
}

export function accessPeriodLabel() {
  const days = accessDays();
  if (days == null) return "Access does not expire.";
  return `Access for ${days} days.`;
}

export function cookieTtlSeconds() {
  const days = accessDays();
  const cookieDays = 30;
  if (days == null) return cookieDays * 24 * 60 * 60;
  return Math.min(days, cookieDays) * 24 * 60 * 60;
}

export function accessExpiresAt(fromSeconds = Math.floor(Date.now() / 1000)) {
  const days = accessDays();
  if (days == null) return null;
  return fromSeconds + days * 24 * 60 * 60;
}

export function redemptionTtlSeconds() {
  const days = accessDays();
  if (days == null) return 60 * 60 * 24 * 365 * 10;
  return (days + 365) * 24 * 60 * 60;
}

export function allowedOrigins() {
  const origins = new Set([canonicalOrigin()]);
  if (process.env.VERCEL_ENV === "preview") {
    for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
      if (host) origins.add(`https://${host.replace(/^https?:\/\//, "")}`);
    }
  }
  return origins;
}

export function missingCoreConfig() {
  const missing = [];
  for (const name of [
    "STRIPE_SECRET_KEY",
    "STRIPE_PRICE_ID",
    "STRIPE_WEBHOOK_SECRET",
    "PAYWALL_COOKIE_SECRET",
    "MONGODB_URI",
    "MONGODB_DB",
  ]) {
    if (!present(name)) missing.push(name);
  }
  if (present("PAYWALL_COOKIE_SECRET") && process.env.PAYWALL_COOKIE_SECRET.length < 32) {
    missing.push("PAYWALL_COOKIE_SECRET");
  }
  if (!csrfSecret()) missing.push("PAYWALL_CSRF_SECRET");
  if (process.env.VERCEL_ENV === "production" && !present("PAYWALL_STRIPE_LIVEMODE")) {
    missing.push("PAYWALL_STRIPE_LIVEMODE");
  }
  const source = contentSource();
  if (source !== "bundled" && source !== "blob") missing.push("PAYWALL_CONTENT_SOURCE");
  if (source === "blob" && !present("BLOB_READ_WRITE_TOKEN") && !present("BLOB_STORE_ID")) {
    missing.push("BLOB_READ_WRITE_TOKEN");
  }
  if (source === "bundled" && !repoPrivateConfirmed()) {
    missing.push("PAYWALL_REPO_PRIVATE_CONFIRMED");
  }
  const live = process.env.PAYWALL_STRIPE_LIVEMODE;
  if (present("PAYWALL_STRIPE_LIVEMODE") && live !== "true" && live !== "false") {
    missing.push("PAYWALL_STRIPE_LIVEMODE");
  }
  return [...new Set(missing)];
}

export function coreConfigReady() {
  return missingCoreConfig().length === 0;
}

export function restoreEmailReady() {
  return present("RESEND_API_KEY") && present("PAYWALL_EMAIL_FROM");
}

export function webhookConfigReady() {
  return coreConfigReady() && present("STRIPE_WEBHOOK_SECRET");
}
