function present(name) {
  const value = process.env[name];
  return typeof value === "string" && value.trim() !== "";
}

function envOr(name, fallback) {
  return present(name) ? process.env[name].trim() : fallback;
}

export function contentSource() {
  return envOr("PAYWALL_CONTENT_SOURCE", "bundled");
}

export function canonicalOrigin() {
  return envOr("PAYWALL_CANONICAL_ORIGIN", "https://www.securegrc.io").replace(/\/$/, "");
}

export function expectedLivemode() {
  return envOr("PAYWALL_STRIPE_LIVEMODE", "false") === "true";
}

export function cookieKid() {
  return envOr("PAYWALL_COOKIE_KID", "k1");
}

export function csrfSecret() {
  if (present("PAYWALL_CSRF_SECRET")) return process.env.PAYWALL_CSRF_SECRET;
  if (present("PAYWALL_COOKIE_SECRET")) {
    return `csrf:${process.env.PAYWALL_COOKIE_SECRET}`;
  }
  return "";
}

export function accessDays() {
  const raw = envOr("PAYWALL_ACCESS_DAYS", "365").toLowerCase();
  if (raw === "0" || raw === "lifetime") return null;
  const days = Number(raw);
  if (!Number.isFinite(days) || days < 0) return 365;
  if (days === 0) return null;
  return days;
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

export function missingCoreConfig() {
  const missing = [];
  for (const name of [
    "STRIPE_SECRET_KEY",
    "STRIPE_PRICE_ID",
    "PAYWALL_COOKIE_SECRET",
    "MONGODB_URI",
    "MONGODB_DB",
  ]) {
    if (!present(name)) missing.push(name);
  }
  if (present("PAYWALL_COOKIE_SECRET") && process.env.PAYWALL_COOKIE_SECRET.length < 32) {
    missing.push("PAYWALL_COOKIE_SECRET");
  }
  const source = contentSource();
  if (source !== "bundled" && source !== "blob") missing.push("PAYWALL_CONTENT_SOURCE");
  if (source === "blob" && !present("BLOB_READ_WRITE_TOKEN") && !present("BLOB_STORE_ID")) {
    missing.push("BLOB_READ_WRITE_TOKEN");
  }
  const live = envOr("PAYWALL_STRIPE_LIVEMODE", "false");
  if (live !== "true" && live !== "false") missing.push("PAYWALL_STRIPE_LIVEMODE");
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
