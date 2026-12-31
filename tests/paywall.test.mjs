import { createHmac } from "node:crypto";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { handlePaywallRequest } from "../lib/paywall/app.js";
import { setContentLoaderForTests } from "../lib/paywall/content-source.js";
import { signAccessCookie, verifyAccessCookie } from "../lib/paywall/cookie.js";
import { setEmailAdapterForTests } from "../lib/paywall/email.js";
import { GUIDE_SLUGS } from "../lib/paywall/guides.js";
import { setStoreForTests, createMemoryStore } from "../lib/paywall/store.js";
import { setStripeForTests } from "../lib/paywall/stripe-client.js";
import { issueCsrf } from "../lib/paywall/csrf.js";

const SECRET = "a".repeat(64);
const PRICE = "price_test_guides";
const BODY = "PREMIUM_EDITION_PLACEHOLDER Premium edition content coming soon.";

function env(overrides = {}) {
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: "rk_test_dummy",
    STRIPE_PRICE_ID: PRICE,
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    PAYWALL_COOKIE_SECRET: SECRET,
    PAYWALL_COOKIE_KID: "k1",
    PAYWALL_CANONICAL_ORIGIN: "https://www.securegrc.io",
    PAYWALL_STRIPE_LIVEMODE: "false",
    PAYWALL_CONTENT_SOURCE: "bundled",
    PAYWALL_ACCESS_DAYS: "365",
    MONGODB_URI: "mongodb://127.0.0.1:27017",
    MONGODB_DB: "securegrc_paywall_test",
    RESEND_API_KEY: "re_test",
    PAYWALL_EMAIL_FROM: "guides@example.com",
    ...overrides,
  });
}

function req(url, init = {}) {
  return new Request(`https://www.securegrc.io${url}`, init);
}

function fakeStripe(overrides = {}) {
  const sessions = overrides.sessions || {};
  return {
    prices: {
      async retrieve() {
        return { id: PRICE, type: "one_time", currency: "gbp", unit_amount: 2900 };
      },
    },
    checkout: {
      sessions: {
        async create(params) {
          fakeStripe.lastCreate = params;
          return { id: "cs_test_created", url: "https://checkout.stripe.com/c/pay/cs_test_created" };
        },
        async retrieve(id) {
          return sessions[id];
        },
        async list() {
          return { data: Object.values(sessions) };
        },
      },
    },
    customers: {
      async list({ email }) {
        return { data: email === "buyer@example.com" ? [{ id: "cus_1" }] : [] };
      },
    },
    webhooks: {
      constructEvent(raw, sig) {
        if (sig !== "valid") throw new Error("bad sig");
        return JSON.parse(raw);
      },
    },
  };
}

function paidSession(id, extra = {}) {
  return {
    id,
    payment_status: "paid",
    mode: "payment",
    status: "complete",
    livemode: false,
    currency: "gbp",
    created: Math.floor(Date.now() / 1000),
    customer_details: { email: "buyer@example.com" },
    metadata: { binding: extra.binding || "unused", guide: "what-is-a-cbom" },
    line_items: { data: [{ quantity: 1, price: { id: PRICE } }] },
    payment_intent: { latest_charge: { refunded: false, amount_refunded: 0, disputed: false } },
    ...extra,
  };
}

let store;

before(() => {
  env();
  store = createMemoryStore();
  setStoreForTests(store);
  setContentLoaderForTests(async () => `<html><body>${BODY}</body></html>`);
  setStripeForTests(fakeStripe());
  setEmailAdapterForTests(async () => {});
});

after(() => {
  setStoreForTests(null);
  setContentLoaderForTests(null);
  setStripeForTests(null);
  setEmailAdapterForTests(null);
});

test("unauthenticated premium paths and aliases return 401 without premium text", async () => {
  env();
  setStoreForTests(store);
  for (const slug of GUIDE_SLUGS) {
    for (const url of [
      `/guides/premium/${slug}`,
      `/guides/premium/${slug}/`,
      `/guides/premium/${slug}/index.html`,
      `/guides/premium/${slug.toUpperCase()}/`,
      `/guides/premium/${slug}/?utm=1`,
    ]) {
      const res = await handlePaywallRequest(req(url));
      const text = await res.text();
      assert.equal(res.status, 401, url);
      assert.equal(text.includes("Premium edition content coming soon."), false, url);
      assert.match(res.headers.get("cache-control"), /private, no-store/);
      assert.equal(res.headers.get("vary"), "Cookie");
      assert.match(res.headers.get("x-robots-tag"), /noindex/);
    }
  }
});

test("free guide URLs are not handled by the paywall", async () => {
  const res = await handlePaywallRequest(req("/what-is-a-cbom/"));
  assert.equal(res, null);
});

test("valid cookie returns premium body", async () => {
  const sid = "cs_test_oksession";
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "ent1", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "ent1" });
  const res = await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Premium edition content coming soon/);
});

test("forged, tampered, unknown kid and expired cookies are rejected", async () => {
  const sid = "cs_test_cookie";
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "ent2", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "ent2" });
  const [body, mac] = signed.token.split(".");
  const tampered = `${body}x.${mac}`;
  const forged = `${body}.${"a".repeat(mac.length)}`;
  const payload = JSON.parse(Buffer.from(body, "base64url").toString());
  payload.exp = Math.floor(Date.now() / 1000) - 10;
  const expiredBody = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const expiredMac = createHmac("sha256", SECRET).update(expiredBody).digest("base64url");
  const kidPayload = { ...payload, kid: "other", exp: Math.floor(Date.now() / 1000) + 1000 };
  const kidBody = Buffer.from(JSON.stringify(kidPayload)).toString("base64url");
  const kidMac = createHmac("sha256", SECRET).update(kidBody).digest("base64url");

  for (const token of [tampered, forged, `${expiredBody}.${expiredMac}`, `${kidBody}.${kidMac}`, "not-a-cookie"]) {
    assert.equal(verifyAccessCookie(token), null);
    const res = await handlePaywallRequest(
      req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${token}` } }),
    );
    assert.equal(res.status, 401);
    assert.equal((await res.text()).includes("Premium edition content coming soon."), false);
  }
});

test("unpaid or wrong-price sessions do not grant access", async () => {
  setStripeForTests(
    fakeStripe({
      sessions: {
        cs_test_unpaid: paidSession("cs_test_unpaid", { payment_status: "unpaid" }),
        cs_test_wrong: paidSession("cs_test_wrong", {
          line_items: { data: [{ quantity: 1, price: { id: "price_other" } }] },
        }),
      },
    }),
  );
  for (const id of ["cs_test_unpaid", "cs_test_wrong"]) {
    const res = await handlePaywallRequest(req(`/api/checkout/success?session_id=${id}`));
    assert.equal(res.status, 402);
    assert.equal(res.headers.get("set-cookie")?.includes("__Host-securegrc_guides") || false, false);
  }
  setStripeForTests(fakeStripe());
});

test("missing env fails closed with 503 and no content", async () => {
  const saved = process.env.MONGODB_URI;
  delete process.env.MONGODB_URI;
  const res = await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/"));
  assert.equal(res.status, 503);
  assert.equal((await res.text()).includes("Premium edition content coming soon."), false);
  process.env.MONGODB_URI = saved;
});

test("checkout rejects missing origin and ignores client price fields", async () => {
  const csrf = issueCsrf();
  const denied = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&price=price_attacker&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(denied.status, 403);

  const ok = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&price=price_attacker&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(ok.status, 303);
  assert.equal(fakeStripe.lastCreate.line_items[0].price, PRICE);
  assert.equal(fakeStripe.lastCreate.automatic_tax, undefined);
  assert.match(fakeStripe.lastCreate.success_url, /^https:\/\/www\.securegrc\.io\/api\/checkout\/success/);
});

test("restore form never sets an access cookie and uses a uniform response", async () => {
  const csrf = issueCsrf();
  const headers = {
    origin: "https://www.securegrc.io",
    "content-type": "application/x-www-form-urlencoded",
    cookie: `__Host-securegrc_csrf=${csrf}`,
  };
  const known = await handlePaywallRequest(
    req("/api/restore", { method: "POST", headers, body: `csrf=${csrf}&email=buyer@example.com` }),
  );
  const unknown = await handlePaywallRequest(
    req("/api/restore", { method: "POST", headers, body: `csrf=${csrf}&email=nobody@example.com` }),
  );
  assert.equal(known.status, unknown.status);
  assert.equal(await known.text(), await unknown.text());
  assert.equal((known.headers.get("set-cookie") || "").includes("__Host-securegrc_guides"), false);
});

test("webhook rejects bad signatures", async () => {
  const res = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": "nope" }, body: "{}" }),
  );
  assert.equal(res.status, 400);
});
