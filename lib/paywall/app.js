import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  CONSENT_VERSION,
  CONSENT_WORDING,
  accessExpiresAt,
  accessPeriodLabel,
  publicOrigin,
  coreConfigReady,
  expectedLivemode,
  priceLabel,
  rateLimitKeySecret,
  redemptionTtlSeconds,
  stripeGraceSeconds,
  restoreEmailReady,
  salesEnabled,
  webhookConfigReady,
} from "./config.js";
import { loadGuideHtml, salesBlockedByPlaceholder } from "./content-source.js";
import { readAccessCookie, signAccessCookie, randomId } from "./cookie.js";
import { checkCheckoutCsrf, checkCsrf, issueCsrf, safeEqual } from "./csrf.js";
import { sendPurchaseConfirmation, sendRestoreEmail } from "./email.js";
import { findPaidPurchaseByEmail, inspectPaidSession, inspectRefundState, loadPrice } from "./entitlement.js";
import {
  BINDING_COOKIE,
  COOKIE_NAME,
  CSRF_COOKIE,
  GUIDE_SLUGS,
  freePathFor,
  isGuideSlug,
  paidPathFor,
} from "./guides.js";
import { validRestoreToken } from "./html.js";
import {
  clearCookieHeader,
  clientIp,
  cookieHeader,
  htmlResponse,
  jsonResponse,
  logSafe,
  parseCookies,
  readBody,
  redirectResponse,
  unavailableResponse,
} from "./http.js";
import { genericRestoreResult, restoreConfirmPage, restorePage, unauthorizedPage } from "./pages.js";
import { isPremiumPrefix, isPrivatePath, isRestorePage, paidSlugFromPath } from "./paths.js";
import { getStore, rateLimit, recordBuyer } from "./store.js";
import { getStripe, validSessionId } from "./stripe-client.js";

const RESTORE_MESSAGE = "If that email has a purchase, we've sent a link to restore access.";
const GENERIC_FAIL = "That restore link is invalid or has expired.";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function keyedHash(value) {
  const secret = rateLimitKeySecret();
  if (!secret) throw new Error("rate_limit_secret_missing");
  return createHmac("sha256", secret).update(String(value).trim().toLowerCase()).digest("hex");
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
  const cached = await store.get(`paycache:${payload.sid}`);
  if (cached) {
    const status = typeof cached === "string" ? JSON.parse(cached) : cached;
    if (status.revoked === true) return false;
    if (status.checkedAt && Date.now() / 1000 - status.checkedAt < 600) return true;
  }
  try {
    const inspected = await inspectRefundState(payload.sid);
    const checkedAt = Math.floor(Date.now() / 1000);
    await store.set(
      `paycache:${payload.sid}`,
      JSON.stringify({ revoked: inspected.revoked, checkedAt }),
      Math.max(600, stripeGraceSeconds()),
    );
    if (inspected.revoked) {
      await store.setNx(`revoke:${payload.sid}`, "1", redemptionTtlSeconds());
      return false;
    }
    return true;
  } catch {
    logSafe("paywall_refund_check_unavailable");
    const last = cached ? (typeof cached === "string" ? JSON.parse(cached) : cached) : null;
    if (last && last.revoked !== true && last.checkedAt && Date.now() / 1000 - last.checkedAt <= stripeGraceSeconds()) {
      return true;
    }
    return "unavailable";
  }
}

async function confirmationStatus(store, sessionId) {
  const raw = await store.get(`confirm:${sessionId}`);
  if (!raw) return null;
  if (raw === "1") return { status: "sent" };
  try {
    return typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return { status: "sent" };
  }
}

async function sendConfirmationOnce(store, sessionId, email, metadata) {
  const current = await confirmationStatus(store, sessionId);
  if (current?.status === "sent") return;
  if (!email || !restoreEmailReady()) {
    await store.set(
      `confirm:${sessionId}`,
      JSON.stringify({ status: "skipped", at: new Date().toISOString() }),
      redemptionTtlSeconds(),
    );
    return;
  }
  try {
    const origin = publicOrigin();
    await sendPurchaseConfirmation({
      to: email,
      accessLabel: accessPeriodLabel(),
      consentVersion: metadata?.consent_version || CONSENT_VERSION,
      consentWording: metadata?.consent_wording || CONSENT_WORDING,
      termsUrl: `${origin}/terms`,
      restoreUrl: `${origin}/guides/restore/`,
      priceLabel: priceLabel(),
    });
    await store.set(
      `confirm:${sessionId}`,
      JSON.stringify({ status: "sent", at: new Date().toISOString() }),
      redemptionTtlSeconds(),
    );
  } catch {
    await store.set(
      `confirm:${sessionId}`,
      JSON.stringify({ status: "failed", at: new Date().toISOString() }),
      redemptionTtlSeconds(),
    );
    logSafe("paywall_confirmation_email_failed");
  }
}

async function servePaid(request, slug) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  const payload = readAccessCookie(request);
  try {
    const active = await entitlementActive(store, payload);
    if (active === "unavailable") return unavailableResponse();
    if (!active) return htmlResponse(401, unauthorizedPage());
    const html = await loadGuideHtml(slug);
    return htmlResponse(200, html);
  } catch {
    return unavailableResponse();
  }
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
  if (!salesEnabled()) return unavailableResponse();
  if (!restoreEmailReady()) return unavailableResponse();
  const store = await readyStore();
  if (!store) return unavailableResponse();
  if (await salesBlockedByPlaceholder()) return unavailableResponse();
  if (!(await rateLimit(store, `rl:checkout:${keyedHash(clientIp(request))}`, 10, 600))) {
    return jsonResponse(429, { error: "rate_limited" });
  }
  let form;
  try {
    form = parseForm(await readBody(request));
  } catch (err) {
    return jsonResponse(err.status || 400, { error: "bad_request" });
  }
  if (!checkCheckoutCsrf(request, form.csrf)) return jsonResponse(403, { error: "csrf" });
  if (form.consent !== "yes") return jsonResponse(400, { error: "consent_required" });
  const slug = isGuideSlug(form.guide) ? form.guide : GUIDE_SLUGS[0];
  const origin = publicOrigin();
  const binding = randomBytes(24).toString("base64url");
  const consentAt = new Date().toISOString();
  try {
    await loadPrice();
    const stripe = getStripe();
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        line_items: [{ price: process.env.STRIPE_PRICE_ID, quantity: 1 }],
        success_url: `${origin}/api/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}${freePathFor(slug)}`,
        customer_creation: "always",
        metadata: {
          product: "guides-bundle",
          binding: sha256(binding),
          guide: slug,
          consent: "yes",
          consent_version: CONSENT_VERSION,
          consent_at: consentAt,
          consent_wording: CONSENT_WORDING,
        },
      },
      { idempotencyKey: `checkout:${sha256(binding)}` },
    );
    if (!session.url || !session.url.startsWith("https://checkout.stripe.com/")) {
      return unavailableResponse();
    }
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
    consentVersion: inspected.session.metadata?.consent_version || CONSENT_VERSION,
    consentAt: inspected.session.metadata?.consent_at || null,
    priceId: process.env.STRIPE_PRICE_ID,
    amount: inspected.session.amount_total,
    currency: inspected.session.currency,
  });
  const won = await store.setNx(`redeem:${sessionId}`, record, redemptionTtlSeconds());
  if (!won) {
    const raced = await store.get(`redeem:${sessionId}`);
    return { reused: true, record: typeof raced === "string" ? JSON.parse(raced) : raced };
  }
  if (inspected.email) {
    await recordBuyer(store, {
      email: inspected.email,
      emailHash: keyedHash(inspected.email),
      sessionId,
      consent: {
        version: inspected.session.metadata?.consent_version || CONSENT_VERSION,
        at: inspected.session.metadata?.consent_at || null,
      },
    });
  }
  return { reused: false, record: JSON.parse(record), email: inspected.email };
}

async function handleSuccess(request) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  if (!(await rateLimit(store, `rl:redeem:${keyedHash(clientIp(request))}`, 20, 600))) {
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
      return redirectResponse(`${publicOrigin()}/guides/restore/`);
    }
    const binding = cookies[BINDING_COOKIE];
    const expected = inspected.session.metadata?.binding;
    if (!binding || !expected || !safeEqual(sha256(binding), expected)) {
      return redirectResponse(`${publicOrigin()}/guides/restore/`);
    }
    if (inspected.session.metadata?.consent !== "yes") {
      return htmlResponse(402, unauthorizedPage());
    }
    if (current && current.sid === sessionId && (await entitlementActive(store, current)) === true) {
      const slug = isGuideSlug(inspected.session.metadata?.guide)
        ? inspected.session.metadata.guide
        : GUIDE_SLUGS[0];
      return redirectResponse(`${publicOrigin()}${paidPathFor(slug)}`);
    }
    const grant = await grantAccess(store, sessionId, inspected);
    if (grant.reused) {
      return redirectResponse(`${publicOrigin()}/guides/restore/`);
    }
    await sendConfirmationOnce(store, sessionId, inspected.email, inspected.session.metadata);
    const signed = signAccessCookie({
      sid: sessionId,
      eid: grant.record.eid,
      accessExp: grant.record.accessExp,
    });
    const slug = isGuideSlug(inspected.session.metadata?.guide)
      ? inspected.session.metadata.guide
      : GUIDE_SLUGS[0];
    return redirectResponse(`${publicOrigin()}${paidPathFor(slug)}`, {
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
  const email = normalizeEmail(form.email);
  const generic = htmlResponse(200, genericRestoreResult(RESTORE_MESSAGE));
  if (!(await rateLimit(store, `rl:restore-ip:${keyedHash(clientIp(request))}`, 10, 3600))) return generic;
  if (email && !(await rateLimit(store, `rl:restore-email:${keyedHash(email)}`, 3, 3600))) return generic;
  if (!restoreEmailReady() || !email) return generic;
  try {
    const purchase = await findPaidPurchaseByEmail(email);
    if (!purchase) return generic;
    const token = randomBytes(32).toString("base64url");
    const hash = sha256(token);
    const emailHash = keyedHash(email);
    const previous = await store.get(`magic-email:${emailHash}`);
    if (previous) await store.del(`magic:${previous}`);
    await store.del(`magic-email:${emailHash}`);
    await store.setNx(`magic:${hash}`, JSON.stringify({ sid: purchase.session.id, emailHash }), 900);
    await store.setNx(`magic-email:${emailHash}`, hash, 900);
    const url = `${publicOrigin()}/api/restore/verify?token=${encodeURIComponent(token)}`;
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
  if (!validRestoreToken(token)) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
  const csrf = issueCsrf();
  return htmlResponse(200, restoreConfirmPage({ csrf, token }), {
    "Set-Cookie": csrfCookie(csrf),
  });
}

async function handleRestoreVerifyPost(request) {
  const store = await readyStore();
  if (!store) return unavailableResponse();
  if (!(await rateLimit(store, `rl:restore-verify:${keyedHash(clientIp(request))}`, 20, 600))) {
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
  if (!validRestoreToken(token)) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
  const hash = sha256(token);
  const raw = await store.getdel(`magic:${hash}`);
  if (!raw) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
  try {
    const record = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (await store.get(`revoke:${record.sid}`)) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
    const inspected = await inspectPaidSession(record.sid);
    if (!inspected.ok) return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
    if (inspected.session.metadata?.product && inspected.session.metadata.product !== "guides-bundle") {
      return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
    }
    let redemption = await store.get(`redeem:${record.sid}`);
    if (!redemption) {
      const grant = await grantAccess(store, record.sid, inspected);
      redemption = grant.record;
    } else {
      redemption = typeof redemption === "string" ? JSON.parse(redemption) : redemption;
      if (redemption.amount != null && inspected.session.amount_total !== redemption.amount) {
        return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
      }
      if (redemption.currency && inspected.session.currency !== redemption.currency) {
        return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
      }
      if (redemption.priceId && process.env.STRIPE_PRICE_ID && redemption.priceId !== process.env.STRIPE_PRICE_ID) {
        return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
      }
    }
    if (redemption.accessExp && redemption.accessExp <= Math.floor(Date.now() / 1000)) {
      return htmlResponse(400, genericRestoreResult(GENERIC_FAIL));
    }
    const signed = signAccessCookie({
      sid: record.sid,
      eid: redemption.eid,
      accessExp: redemption.accessExp,
    });
    await sendConfirmationOnce(store, record.sid, inspected.email, inspected.session.metadata);
    return redirectResponse(`${publicOrigin()}${paidPathFor(GUIDE_SLUGS[0])}`, {
      "Set-Cookie": cookieHeader(COOKIE_NAME, signed.token, { maxAge: signed.maxAge }),
    });
  } catch {
    return unavailableResponse();
  }
}

async function revokeFromCharge(charge) {
  const paymentIntent = charge.payment_intent;
  if (!paymentIntent) return;
  const sessions = await getStripe().checkout.sessions.list({
    payment_intent: paymentIntent,
    limit: 1,
  });
  const session = sessions.data[0];
  if (session) {
    const store = getStore();
    await store.setNx(`revoke:${session.id}`, "1", redemptionTtlSeconds());
    await store.del(`paycache:${session.id}`);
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
  if (Boolean(event.livemode) !== expectedLivemode()) {
    return jsonResponse(400, { error: "livemode_mismatch" });
  }
  const claim = await store.claimEvent(event.id, 60);
  if (claim.status === "done") return jsonResponse(200, { received: true, duplicate: true });
  if (claim.status !== "claimed") return jsonResponse(500, { error: "retry" });
  try {
    if (event.type === "charge.refunded" || event.type === "charge.dispute.created") {
      await revokeFromCharge(event.data.object);
    }
    await store.completeEvent(event.id, claim.token);
    return jsonResponse(200, { received: true });
  } catch {
    await store.releaseEvent(event.id, claim.token);
    return jsonResponse(500, { error: "retry" });
  }
}

async function handleLogout() {
  return redirectResponse(`${publicOrigin()}${freePathFor(GUIDE_SLUGS[0])}`, {
    "Set-Cookie": clearCookieHeader(COOKIE_NAME),
  });
}

function requestPath(request) {
  const url = new URL(request.url);
  if (url.pathname === "/api/paywall") {
    return url.searchParams.get("path") || url.pathname;
  }
  return url.pathname;
}

export async function handlePaywallRequest(request) {
  const path = requestPath(request);

  if (isPrivatePath(path)) return htmlResponse(404, unauthorizedPage());

  const paidSlug = paidSlugFromPath(path);
  if (paidSlug) return servePaid(request, paidSlug);
  if (isPremiumPrefix(path)) return htmlResponse(404, unauthorizedPage());

  if (path === "/api/offer" && request.method === "GET") {
    return jsonResponse(200, {
      salesEnabled: salesEnabled() && !(await salesBlockedByPlaceholder()),
      priceLabel: priceLabel(),
      accessLabel: accessPeriodLabel(),
    });
  }
  if (path === "/api/csrf" && request.method === "GET") {
    const csrf = issueCsrf();
    return jsonResponse(200, { csrf }, { "Set-Cookie": csrfCookie(csrf) });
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
