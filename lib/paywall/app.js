import { createHash, randomBytes } from "node:crypto";
import {
  canonicalOrigin,
  coreConfigReady,
  restoreEmailReady,
  webhookConfigReady,
  accessExpiresAt,
  redemptionTtlSeconds,
} from "./config.js";
import { loadGuideHtml } from "./content-source.js";
import { readAccessCookie, signAccessCookie, randomId } from "./cookie.js";
import { checkCsrf, issueCsrf } from "./csrf.js";
import { sendRestoreEmail } from "./email.js";
import { findPaidPurchaseByEmail, inspectPaidSession, loadPrice } from "./entitlement.js";
import {
  BINDING_COOKIE,
  COOKIE_NAME,
  CSRF_COOKIE,
  GUIDE_SLUGS,
  isGuideSlug,
  paidPathFor,
} from "./guides.js";
import {
  clearCookieHeader,
  clientIp,
  cookieHeader,
  htmlResponse,
  jsonResponse,
  parseCookies,
  readBody,
  redirectResponse,
  unavailableResponse,
} from "./http.js";
import {
  genericRestoreResult,
  guidesIndexPage,
  restoreConfirmPage,
  restorePage,
  teaserPage,
  unauthorizedPage,
} from "./pages.js";
import { isPrivatePath, isRestorePage, paidSlugFromPath } from "./paths.js";
import { recordBuyer } from "./store.js";
import { getStore, rateLimit } from "./store.js";
import { getStripe, validSessionId } from "./stripe-client.js";

const RESTORE_MESSAGE = "If that email has a purchase, we've sent a link to restore access.";
const GENERIC_FAIL = "That restore link is invalid or has expired.";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function formatPrice(price) {
  const amount = (price.unit_amount || 0) / 100;
  return new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: String(price.currency || "gbp").toUpperCase(),
  }).format(amount);
}

async function readyStore() {
  if (!coreConfigReady()) return null;
  try {
    const store = getStore();
    await store.ping();
    return store;
  } catch {
    return null;
  }
}

function csrfCookie(token) {
  return cookieHeader(CSRF_COOKIE, token, { maxAge: 60 * 60 * 2 });
}

async function entitlementActive(store, payload) {
  if (!payload) return false;
  const revoked = await store.get(`revoke:${payload.sid}`);
  if (revoked) return false;
  const redemption = await store.get(`redeem:${payload.sid}`);
  if (!redemption) return false;
  const record = typeof redemption === "string" ? JSON.parse(redemption) : redemption;
  if (record.eid !== payload.eid) return false;
  if (record.accessExp && record.accessExp <= Math.floor(Date.now() / 1000)) return false;
  return true;
}

async function servePaid(request, slug) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  const payload = readAccessCookie(request);
  try {
    if (!(await entitlementActive(store, payload))) {
      return htmlResponse(401, unauthorizedPage());
    }
    const html = await loadGuideHtml(slug);
    return htmlResponse(200, html);
  } catch {
    return unavailableResponse();
  }
}

async function priceLabel() {
  try {
    return formatPrice(await loadPrice());
  } catch {
    return null;
  }
}

async function serveTeaser(slug) {
  if (!coreConfigReady()) {
    return htmlResponse(200, teaserPage(slug, { unavailable: true, csrf: "" }), {
      "Set-Cookie": csrfCookie(issueCsrf()),
    });
  }
  const csrf = issueCsrf();
  const label = await priceLabel();
  return htmlResponse(200, teaserPage(slug, { priceLabel: label, csrf, unavailable: !label }), {
    "Set-Cookie": csrfCookie(csrf),
    "X-Robots-Tag": "index, follow",
  });
}

async function serveGuidesIndex() {
  const csrf = issueCsrf();
  const label = coreConfigReady() ? await priceLabel() : null;
  return htmlResponse(
    200,
    guidesIndexPage({ priceLabel: label, csrf, unavailable: !coreConfigReady() || !label }),
    { "Set-Cookie": csrfCookie(csrf), "X-Robots-Tag": "index, follow" },
  );
}

async function serveRestoreForm(message, unavailable) {
  const csrf = issueCsrf();
  return htmlResponse(200, restorePage({ csrf, message, unavailable }), {
    "Set-Cookie": csrfCookie(csrf),
  });
}

function parseForm(buf) {
  return Object.fromEntries(new URLSearchParams(buf.toString("utf8")));
}

async function handleCheckout(request) {
  if (request.method !== "POST") return jsonResponse(405, { error: "method_not_allowed" });
  const store = await readyStore();
  if (!store) return unavailableResponse();
  if (!(await rateLimit(store, `rl:checkout:${clientIp(request)}`, 10, 600))) {
    return jsonResponse(429, { error: "rate_limited" });
  }
  let form;
  try {
    form = parseForm(await readBody(request));
  } catch (err) {
    return jsonResponse(err.status || 400, { error: "bad_request" });
  }
  if (!checkCsrf(request, form.csrf)) return jsonResponse(403, { error: "csrf" });
  const slug = isGuideSlug(form.guide) ? form.guide : GUIDE_SLUGS[0];
  const origin = canonicalOrigin();
  const binding = randomBytes(24).toString("base64url");
  try {
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }],
        success_url: `${origin}/api/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/${slug}/`,
        customer_creation: "always",
        metadata: {
          product: "guides-bundle",
          binding: sha256(binding),
          guide: slug,
        },
      },
      { idempotencyKey: `checkout:${sha256(binding)}` },
    );
    if (!session.url) return unavailableResponse();
    return redirectResponse(session.url, {
      "Set-Cookie": cookieHeader(BINDING_COOKIE, binding, { maxAge: 60 * 60 * 24 }),
    });
  } catch {
    return unavailableResponse();
  }
}

async function grantAccess(store, sessionId, inspected) {
  const existing = await store.get(`redeem:${sessionId}`);
  if (existing) return { reused: true, record: typeof existing === "string" ? JSON.parse(existing) : existing };
  const eid = randomId();
  const accessExp = accessExpiresAt();
  const record = JSON.stringify({
    eid,
    accessExp,
    created: Math.floor(Date.now() / 1000),
  });
  const won = await store.setNx(`redeem:${sessionId}`, record, redemptionTtlSeconds());
  if (!won) {
    const raced = await store.get(`redeem:${sessionId}`);
    return { reused: true, record: typeof raced === "string" ? JSON.parse(raced) : raced };
  }
  if (inspected.email) {
    await recordBuyer(store, {
      email: inspected.email,
      emailHash: sha256(inspected.email.trim().toLowerCase()),
      sessionId,
    });
  }
  return { reused: false, record: JSON.parse(record), email: inspected.email };
}

async function handleSuccess(request) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  if (!(await rateLimit(store, `rl:redeem:${clientIp(request)}`, 20, 600))) {
    return jsonResponse(429, { error: "rate_limited" });
  }
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") || "";
  if (!validSessionId(sessionId)) return htmlResponse(401, unauthorizedPage());
  const cookies = parseCookies(request.headers.get("cookie"));
  const current = readAccessCookie(request);
  try {
    const inspected = await inspectPaidSession(sessionId);
    if (!inspected.ok) return htmlResponse(402, unauthorizedPage());
    if (inspected.ageSeconds > 60 * 60 * 24) {
      return redirectResponse(`${canonicalOrigin()}/guides/restore/`);
    }
    const binding = cookies[BINDING_COOKIE];
    const expected = inspected.session.metadata?.binding;
    if (!binding || !expected || sha256(binding) !== expected) {
      return redirectResponse(`${canonicalOrigin()}/guides/restore/`);
    }
    if (current && current.sid === sessionId && (await entitlementActive(store, current))) {
      const slug = isGuideSlug(inspected.session.metadata?.guide)
        ? inspected.session.metadata.guide
        : GUIDE_SLUGS[0];
      return redirectResponse(`${canonicalOrigin()}${paidPathFor(slug)}`);
    }
    const grant = await grantAccess(store, sessionId, inspected);
    if (grant.reused) {
      return redirectResponse(`${canonicalOrigin()}/guides/restore/`);
    }
    const signed = signAccessCookie({
      sid: sessionId,
      eid: grant.record.eid,
      accessExp: grant.record.accessExp,
    });
    const slug = isGuideSlug(inspected.session.metadata?.guide)
      ? inspected.session.metadata.guide
      : GUIDE_SLUGS[0];
    return redirectResponse(`${canonicalOrigin()}${paidPathFor(slug)}`, {
      "Set-Cookie": cookieHeader(COOKIE_NAME, signed.token, { maxAge: signed.maxAge }),
    });
  } catch {
    return unavailableResponse();
  }
}

function normalizeEmail(value) {
  const email = String(value || "").trim();
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1).toLowerCase();
  if (!local || !domain || email.length > 254) return null;
  return `${local}@${domain}`;
}

async function handleRestorePost(request) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  let form;
  try {
    form = parseForm(await readBody(request));
  } catch (err) {
    return jsonResponse(err.status || 400, { error: "bad_request" });
  }
  if (!checkCsrf(request, form.csrf)) return jsonResponse(403, { error: "csrf" });
  const ip = clientIp(request);
  const email = normalizeEmail(form.email);
  const generic = htmlResponse(200, genericRestoreResult(RESTORE_MESSAGE));
  if (!(await rateLimit(store, `rl:restore-ip:${ip}`, 10, 3600))) return generic;
  if (email && !(await rateLimit(store, `rl:restore-email:${sha256(email)}`, 3, 3600))) return generic;
  if (!restoreEmailReady() || !email) return generic;
  try {
    const purchase = await findPaidPurchaseByEmail(email);
    if (!purchase) return generic;
    const token = randomBytes(32).toString("base64url");
    const hash = sha256(token);
    const previous = await store.get(`magic-email:${sha256(email)}`);
    if (previous) await store.del(`magic:${previous}`);
    await store.del(`magic-email:${sha256(email)}`);
    await store.setNx(`magic:${hash}`, JSON.stringify({ sid: purchase.session.id, emailHash: sha256(email) }), 900);
    await store.setNx(`magic-email:${sha256(email)}`, hash, 900);
    const url = `${canonicalOrigin()}/api/restore/verify?token=${encodeURIComponent(token)}`;
    await sendRestoreEmail({ to: email, url });
  } catch {
    return generic;
  }
  return generic;
}

async function handleRestoreVerifyGet(request) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  const token = new URL(request.url).searchParams.get("token") || "";
  const csrf = issueCsrf();
  return htmlResponse(200, restoreConfirmPage({ csrf, token }), {
    "Set-Cookie": csrfCookie(csrf),
  });
}

async function handleRestoreVerifyPost(request) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  if (!(await rateLimit(store, `rl:restore-verify:${clientIp(request)}`, 20, 600))) {
    return htmlResponse(429, genericRestoreResult(GENERIC_FAIL));
  }
  let form;
  try {
    form = parseForm(await readBody(request));
  } catch {
    return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
  }
  if (!checkCsrf(request, form.csrf)) return htmlResponse(403, genericRestoreResult(GENERIC_FAIL));
  const token = String(form.token || "");
  if (token.length < 32) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
  const hash = sha256(token);
  const raw = await store.getdel(`magic:${hash}`);
  if (!raw) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
  try {
    const record = typeof raw === "string" ? JSON.parse(raw) : raw;
    const inspected = await inspectPaidSession(record.sid);
    if (!inspected.ok) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
    let redemption = await store.get(`redeem:${record.sid}`);
    if (!redemption) {
      const grant = await grantAccess(store, record.sid, inspected);
      redemption = grant.record;
    } else {
      redemption = typeof redemption === "string" ? JSON.parse(redemption) : redemption;
    }
    if (redemption.accessExp && redemption.accessExp <= Math.floor(Date.now() / 1000)) {
      return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
    }
    const signed = signAccessCookie({
      sid: record.sid,
      eid: redemption.eid,
      accessExp: redemption.accessExp,
    });
    return redirectResponse(`${canonicalOrigin()}${paidPathFor(GUIDE_SLUGS[0])}`, {
      "Set-Cookie": cookieHeader(COOKIE_NAME, signed.token, { maxAge: signed.maxAge }),
    });
  } catch {
    return unavailableResponse();
  }
}

async function handleWebhook(request) {
  if (!webhookConfigReady()) return unavailableResponse();
  const store = await readyStore();
  if (!store) return unavailableResponse();
  const raw = await request.text();
  const signature = request.headers.get("stripe-signature");
  let event;
  try {
    event = getStripe().webhooks.constructEvent(raw, signature, process.env.STRIPE_WEBHOOK_SECRET);
  } catch {
    return jsonResponse(400, { error: "invalid_signature" });
  }
  const fresh = await store.setNx(`evt:${event.id}`, "1", 60 * 60 * 24 * 30);
  if (!fresh) return jsonResponse(200, { received: true, duplicate: true });
  try {
    if (event.type === "charge.refunded" || event.type === "charge.dispute.created") {
      const charge = event.data.object;
      const paymentIntent = charge.payment_intent;
      if (paymentIntent) {
        const sessions = await getStripe().checkout.sessions.list({
          payment_intent: paymentIntent,
          limit: 1,
        });
        const session = sessions.data[0];
        if (session) await store.setNx(`revoke:${session.id}`, "1", redemptionTtlSeconds());
      }
    }
    return jsonResponse(200, { received: true });
  } catch {
    await store.del(`evt:${event.id}`);
    return jsonResponse(500, { error: "retry" });
  }
}

async function handleLogout() {
  return redirectResponse(`${canonicalOrigin()}/guides/`, {
    "Set-Cookie": clearCookieHeader(COOKIE_NAME),
  });
}

export async function handlePaywallRequest(request) {
  const url = new URL(request.url);
  const path = url.searchParams.get("path") || url.pathname;

  if (isPrivatePath(path)) return htmlResponse(404, unauthorizedPage());

  const paidSlug = paidSlugFromPath(path);
  if (paidSlug) return servePaid(request, paidSlug);

  if ((path === "/api/price" || url.pathname === "/api/price") && request.method === "GET") {
    if (!coreConfigReady()) return jsonResponse(503, { error: "unavailable" });
    try {
      const price = await loadPrice();
      return jsonResponse(200, {
        label: formatPrice(price),
        currency: price.currency,
      });
    } catch {
      return jsonResponse(503, { error: "unavailable" });
    }
  }

  if (path === "/api/csrf" && request.method === "GET") {
    const csrf = issueCsrf();
    return jsonResponse(200, { csrf }, { "Set-Cookie": csrfCookie(csrf), "X-Robots-Tag": "noindex, nofollow" });
  }
  if (path === "/api/checkout") return handleCheckout(request);
  if (path === "/api/checkout/success") return handleSuccess(request);
  if (path === "/api/restore" && request.method === "POST") return handleRestorePost(request);
  if (path === "/api/restore/verify" && request.method === "GET") return handleRestoreVerifyGet(request);
  if (path === "/api/restore/verify" && request.method === "POST") return handleRestoreVerifyPost(request);
  if (path === "/api/webhook" && request.method === "POST") return handleWebhook(request);
  if (path === "/api/logout" && request.method === "POST") return handleLogout();

  if (isRestorePage(path)) {
    return serveRestoreForm("", !restoreEmailReady());
  }

  return null;
}

export function isPaywallPath(pathname) {
  return Boolean(
    paidSlugFromPath(pathname) ||
      teaserSlugFromPath(pathname) ||
      isGuidesIndex(pathname) ||
      isRestorePage(pathname) ||
      isPrivatePath(pathname) ||
      pathname.startsWith("/api/"),
  );
}
