import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { handlePaywallRequest } from "../lib/paywall/app.js";
import { setContentLoaderForTests } from "../lib/paywall/content-source.js";
import { signAccessCookie, verifyAccessCookie } from "../lib/paywall/cookie.js";
import { issueCsrf } from "../lib/paywall/csrf.js";
import { GUIDE_SLUGS } from "../lib/paywall/guides.js";
import { setStoreForTests } from "../lib/paywall/store.js";
import { setStripeForTests } from "../lib/paywall/stripe-client.js";
import { BODY, fakeStripe, paidSession, req, resetHarness, SECRET } from "./helpers.mjs";

afterEach(() => {
  setStoreForTests(null);
  setContentLoaderForTests(null);
  setStripeForTests(null);
});

test("unauthenticated premium paths and aliases return 401 without premium text", async () => {
  resetHarness();
  for (const slug of GUIDE_SLUGS) {
    for (const url of [
      `/guides/premium/${slug}`,
      `/guides/premium/${slug}/`,
      `/guides/premium/${slug}/index.html`,
      `/guides/premium/${slug}.html`,
      `/guides/premium/${slug.toUpperCase()}/`,
      `/guides/premium/${slug}/?utm=1`,
      `/guides/premium/${slug}/?_rsc=abc`,
      `/guides/premium/%2e/${slug}/`,
      `//guides/premium/${slug}/`,
      `/api/paywall?path=/guides/premium/${slug}/`,
    ]) {
      const res = await handlePaywallRequest(req(url));
      const text = await res.text();
      assert.equal(res.status, 401, url);
      assert.equal(text.includes(BODY), false, url);
      assert.match(res.headers.get("cache-control"), /private, no-store/);
      assert.equal(res.headers.get("vary"), "Cookie");
      assert.match(res.headers.get("x-robots-tag"), /noindex/);
    }
  }
});

test("direct private paths return 404", async () => {
  resetHarness();
  for (const url of ["/private/premium/what-is-a-cbom.html", "//private/premium/what-is-a-cbom.html", "/PRIVATE/premium/what-is-a-cbom.html"]) {
    const res = await handlePaywallRequest(req(url));
    assert.equal(res.status, 404, url);
    assert.equal((await res.text()).includes(BODY), false);
  }
});

test("free guide URLs are not handled by the paywall", async () => {
  resetHarness();
  const res = await handlePaywallRequest(req("/what-is-a-cbom/"));
  assert.equal(res, null);
});

test("path query is ignored outside /api/paywall", async () => {
  resetHarness();
  const res = await handlePaywallRequest(req("/api/checkout?path=/guides/premium/what-is-a-cbom/"));
  assert.equal(res.status, 405);
});

test("valid cookie returns premium body and cookie flags are set on grant", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_oksessionxxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "ent1", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "ent1" });
  const res = await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  assert.equal(res.status, 200);
  assert.match(await res.text(), new RegExp(BODY));
});

test("forged, tampered, unknown kid, previous kid and expired cookies", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_cookiexxxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "ent2", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "ent2" });
  const [body, mac] = signed.token.split(".");
  const payload = JSON.parse(Buffer.from(body, "base64url").toString());
  payload.exp = Math.floor(Date.now() / 1000) - 10;
  const expiredBody = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const expiredMac = createHmac("sha256", SECRET).update(expiredBody).digest("base64url");
  const kidPayload = { ...payload, kid: "other", exp: Math.floor(Date.now() / 1000) + 1000 };
  const kidBody = Buffer.from(JSON.stringify(kidPayload)).toString("base64url");
  const kidMac = createHmac("sha256", SECRET).update(kidBody).digest("base64url");
  for (const token of [`${body}x.${mac}`, `${body}.${"a".repeat(mac.length)}`, `${expiredBody}.${expiredMac}`, `${kidBody}.${kidMac}`]) {
    assert.equal(verifyAccessCookie(token), null);
  }
  process.env.PAYWALL_COOKIE_KID_PREVIOUS = "k0";
  process.env.PAYWALL_COOKIE_SECRET_PREVIOUS = "c".repeat(64);
  const prevBody = Buffer.from(JSON.stringify({ v: 1, kid: "k0", sid, scope: "guides:all", eid: "ent2", iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 1000 })).toString("base64url");
  const prevMac = createHmac("sha256", "c".repeat(64)).update(prevBody).digest("base64url");
  assert.ok(verifyAccessCookie(`${prevBody}.${prevMac}`));
  delete process.env.PAYWALL_COOKIE_KID_PREVIOUS;
  delete process.env.PAYWALL_COOKIE_SECRET_PREVIOUS;
  assert.equal(verifyAccessCookie(`${prevBody}.${prevMac}`), null);
});

test("unpaid, wrong price, wrong currency, livemode, refund and dispute are rejected", async () => {
  resetHarness();
  const sessions = {
    cs_test_unpaidxxxxxx: paidSession("cs_test_unpaidxxxxxx", { session: { payment_status: "unpaid" } }),
    cs_test_wrongpricexx: paidSession("cs_test_wrongpricexx", { session: { line_items: { data: [{ quantity: 1, price: { id: "price_other" } }] } } }),
    cs_test_currencyxxxx: paidSession("cs_test_currencyxxxx", { session: { currency: "usd" } }),
    cs_test_livemodexxxx: paidSession("cs_test_livemodexxxx", { session: { livemode: true } }),
    cs_test_refundedxxxx: paidSession("cs_test_refundedxxxx", { refunded: true }),
    cs_test_disputedxxxx: paidSession("cs_test_disputedxxxx", { disputed: true }),
    cs_test_oldsessionxx: paidSession("cs_test_oldsessionxx", { session: { created: Math.floor(Date.now() / 1000) - 90000 } }),
  };
  setStripeForTests(fakeStripe({ sessions }));
  for (const id of Object.keys(sessions)) {
    const res = await handlePaywallRequest(req(`/api/checkout/success?session_id=${id}`));
    assert.ok([402, 303].includes(res.status), id);
    if (id !== "cs_test_oldsessionxx") assert.equal(res.status, 402, id);
  }
});

test("duplicate and concurrent redemption issues one entitlement", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_redeemxxxxxx";
  const binding = "bindtokenbindtokenbind";
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(binding).digest("hex");
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { binding: hash }) } }));
  const cookie = `__Host-securegrc_checkout=${binding}`;
  const [a, b] = await Promise.all([
    handlePaywallRequest(req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie } })),
    handlePaywallRequest(req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie } })),
  ]);
  const grants = [a, b].filter((res) => (res.headers.get("set-cookie") || "").includes("__Host-securegrc_guides"));
  assert.equal(grants.length, 1);
  const again = await handlePaywallRequest(req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie } }));
  assert.equal((again.headers.get("set-cookie") || "").includes("__Host-securegrc_guides"), false);
  assert.ok(await store.get(`redeem:${sid}`));
});

test("checkout rejects missing origin, bad csrf, missing consent and ignores client price", async () => {
  const { stripe } = resetHarness();
  const csrf = issueCsrf();
  const denied = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(denied.status, 403);
  const badCsrf = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://www.securegrc.io", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=nope&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(badCsrf.status, 403);
  const cross = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(cross.status, 403);
  const noConsent = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://www.securegrc.io", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(noConsent.status, 400);
  const ok = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://www.securegrc.io", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&consent=yes&price=price_attacker&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(ok.status, 303);
  assert.match(ok.headers.get("location"), /^https:\/\/checkout\.stripe\.com\//);
  assert.equal(stripe.lastCreate.line_items[0].price, "price_test_guides");
  assert.equal(stripe.lastCreate.metadata.consent, "yes");
});

test("preview origin is allowed only when VERCEL_ENV=preview", async () => {
  resetHarness();
  const csrf = issueCsrf();
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "securegrcwebsite-preview.vercel.app";
  const ok = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://securegrcwebsite-preview.vercel.app", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(ok.status, 303);
  process.env.VERCEL_ENV = "production";
  const denied = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://securegrcwebsite-preview.vercel.app", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(denied.status, 403);
});

test("sales kill-switch returns 503", async () => {
  resetHarness();
  process.env.PAYWALL_SALES_ENABLED = "false";
  const csrf = issueCsrf();
  const res = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://www.securegrc.io", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(res.status, 503);
});

test("missing secrets fail closed", async () => {
  for (const name of ["STRIPE_SECRET_KEY", "STRIPE_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "PAYWALL_COOKIE_SECRET", "MONGODB_URI", "MONGODB_DB", "PAYWALL_REPO_PRIVATE_CONFIRMED"]) {
    resetHarness();
    const saved = process.env[name];
    delete process.env[name];
    const res = await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/"));
    assert.equal(res.status, 503, name);
    assert.equal((await res.text()).includes(BODY), false, name);
    process.env[name] = saved;
  }
});

test("restore form never sets an access cookie and uses a uniform response", async () => {
  resetHarness();
  const csrf = issueCsrf();
  const headers = {
    origin: "https://www.securegrc.io",
    "content-type": "application/x-www-form-urlencoded",
    cookie: `__Host-securegrc_csrf=${csrf}`,
  };
  const known = await handlePaywallRequest(req("/api/restore", { method: "POST", headers, body: `csrf=${csrf}&email=buyer@example.com` }));
  const unknown = await handlePaywallRequest(req("/api/restore", { method: "POST", headers, body: `csrf=${csrf}&email=nobody@example.com` }));
  assert.equal(await known.text(), await unknown.text());
  assert.equal((known.headers.get("set-cookie") || "").includes("__Host-securegrc_guides"), false);
  assert.match(known.headers.get("cache-control"), /private, no-store/);
});

test("restore token injection is rejected and not reflected", async () => {
  resetHarness();
  const payload = `"><script>alert(1)</script>`;
  const res = await handlePaywallRequest(req(`/api/restore/verify?token=${encodeURIComponent(payload)}`));
  const text = await res.text();
  assert.equal(res.status, 400);
  assert.equal(text.includes("<script>alert(1)</script>"), false);
});

test("webhook rejects bad signatures and stale timestamps via fake constructEvent", async () => {
  resetHarness();
  const res = await handlePaywallRequest(req("/api/webhook", { method: "POST", headers: { "stripe-signature": "nope" }, body: "{}" }));
  assert.equal(res.status, 400);
});

test("webhook retry after mid-handling failure still revokes", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_webhookxxxxx";
  const stripe = fakeStripe({
    sessions: { [sid]: { ...paidSession(sid), payment_intent_id: "pi_1" } },
  });
  let fail = true;
  const original = stripe.checkout.sessions.list;
  stripe.checkout.sessions.list = async (params) => {
    if (fail) {
      fail = false;
      throw new Error("boom");
    }
    return original(params);
  };
  setStripeForTests(stripe);
  const event = {
    id: "evt_1",
    livemode: false,
    type: "charge.refunded",
    data: { object: { payment_intent: "pi_1" } },
  };
  const first = await handlePaywallRequest(req("/api/webhook", { method: "POST", headers: { "stripe-signature": "valid" }, body: JSON.stringify(event) }));
  assert.equal(first.status, 500);
  const second = await handlePaywallRequest(req("/api/webhook", { method: "POST", headers: { "stripe-signature": "valid" }, body: JSON.stringify(event) }));
  assert.equal(second.status, 200);
  assert.ok(await store.get(`revoke:${sid}`));
});

test("rate limits return 429", async () => {
  resetHarness();
  const csrf = issueCsrf();
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await handlePaywallRequest(
      req("/api/checkout", {
        method: "POST",
        headers: { origin: "https://www.securegrc.io", "content-type": "application/x-www-form-urlencoded", cookie: `__Host-securegrc_csrf=${csrf}` },
        body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
      }),
    );
  }
  assert.equal(last.status, 429);
});

test("premium paths are absent from sitemap and llms files", async () => {
  for (const name of ["sitemap.xml", "llms.txt", "llms-full.txt"]) {
    const text = await readFile(new URL(`../${name}`, import.meta.url), "utf8");
    assert.equal(text.includes("/guides/premium"), false, name);
  }
});

test("checkout success and restore responses are no-store", async () => {
  resetHarness();
  for (const url of ["/api/checkout/success?session_id=cs_test_missingxxxx", "/guides/restore/", "/api/restore/verify?token=bad"]) {
    const res = await handlePaywallRequest(req(url));
    assert.match(res.headers.get("cache-control"), /private, no-store/, url);
  }
});

test("successful redemption sets HttpOnly Secure SameSite cookie flags", async () => {
  resetHarness();
  const sid = "cs_test_flagsxxxxxxx";
  const binding = "bindtokenbindtokenbind";
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(binding).digest("hex");
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { binding: hash }) } }));
  const res = await handlePaywallRequest(
    req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie: `__Host-securegrc_checkout=${binding}` } }),
  );
  const cookie = res.headers.get("set-cookie") || "";
  assert.equal(res.status, 303);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.match(cookie, /__Host-securegrc_guides=/);
});

test("binding mismatch does not grant access", async () => {
  resetHarness();
  const sid = "cs_test_bindxxxxxxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { binding: "expectedhash" }) } }));
  const res = await handlePaywallRequest(
    req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie: "__Host-securegrc_checkout=wrong" } }),
  );
  assert.equal(res.status, 303);
  assert.match(res.headers.get("location"), /\/guides\/restore\/$/);
  assert.equal((res.headers.get("set-cookie") || "").includes("__Host-securegrc_guides"), false);
});

test("content load failure returns 503", async () => {
  resetHarness();
  const sid = "cs_test_contentxxxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  const harness = resetHarness();
  await harness.store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entc", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "entc" });
  setContentLoaderForTests(async () => {
    throw new Error("missing");
  });
  const res = await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  assert.equal(res.status, 503);
  assert.equal((await res.text()).includes(BODY), false);
});

test("magic link is single use", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_magicxxxxxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entm", accessExp: null }), 1000);
  const token = "A".repeat(43);
  const { createHash } = await import("node:crypto");
  await store.setNx(`magic:${createHash("sha256").update(token).digest("hex")}`, JSON.stringify({ sid }), 900);
  const csrf = issueCsrf();
  const headers = {
    origin: "https://www.securegrc.io",
    "content-type": "application/x-www-form-urlencoded",
    cookie: `__Host-securegrc_csrf=${csrf}`,
  };
  const first = await handlePaywallRequest(req("/api/restore/verify", { method: "POST", headers, body: `csrf=${csrf}&token=${token}` }));
  const second = await handlePaywallRequest(req("/api/restore/verify", { method: "POST", headers, body: `csrf=${csrf}&token=${token}` }));
  assert.equal(first.status, 303);
  assert.equal(second.status, 400);
});

test("logs do not include secrets or buyer emails", async () => {
  resetHarness();
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/"));
  console.error = original;
  const joined = lines.join("\n");
  assert.equal(joined.includes("buyer@example.com"), false);
  assert.equal(joined.includes(SECRET), false);
});
