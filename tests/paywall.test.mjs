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
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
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
  const { store } = resetHarness();
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/"));
  const sid = "cs_test_logsessionxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entlog", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "entlog" });
  const stripe = fakeStripe({ sessions: { [sid]: paidSession(sid) } });
  stripe.checkout.sessions.retrieve = async () => {
    throw new Error("stripe down buyer@example.com");
  };
  setStripeForTests(stripe);
  await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  const { setEmailAdapterForTests } = await import("../lib/paywall/email.js");
  setEmailAdapterForTests(async () => {
    throw new Error("send failed for buyer@example.com");
  });
  const binding = "bindtokenbindtokenbind";
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(binding).digest("hex");
  const paySid = "cs_test_logconfirmxx";
  setStripeForTests(fakeStripe({ sessions: { [paySid]: paidSession(paySid, { binding: hash }) } }));
  await handlePaywallRequest(
    req(`/api/checkout/success?session_id=${paySid}`, { headers: { cookie: `__Host-securegrc_checkout=${binding}` } }),
  );
  console.error = original;
  const joined = lines.join("\n");
  assert.equal(joined.includes("buyer@example.com"), false);
  assert.equal(joined.includes(SECRET), false);
  assert.equal(joined.includes("whsec_test"), false);
  assert.equal(joined.includes("rk_test_dummy"), false);
  assert.equal(joined.includes("re_test"), false);
});

test("purchase confirmation email is sent once and does not block access if it fails", async () => {
  const { emails } = resetHarness();
  const sid = "cs_test_confirmxxxxx";
  const binding = "bindtokenbindtokenbind";
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(binding).digest("hex");
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { binding: hash }) } }));
  const res = await handlePaywallRequest(
    req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie: `__Host-securegrc_checkout=${binding}` } }),
  );
  assert.equal(res.status, 303);
  assert.equal(emails.length, 1);
  assert.match(emails[0].text, /Premium post-quantum guides bundle/);
  assert.match(emails[0].text, /Access for 365 days/);
  assert.match(emails[0].text, /lose the 14-day cancellation right/);
  assert.match(emails[0].text, /\/terms/);
  assert.match(emails[0].text, /\/guides\/restore\//);
  const again = await handlePaywallRequest(
    req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie: `__Host-securegrc_checkout=${binding}` } }),
  );
  assert.equal(again.status, 303);
  assert.equal(emails.length, 1);

  const failed = resetHarness();
  const { setEmailAdapterForTests } = await import("../lib/paywall/email.js");
  setEmailAdapterForTests(async () => {
    throw new Error("send_failed");
  });
  const sid2 = "cs_test_confirmfailxx";
  setStripeForTests(fakeStripe({ sessions: { [sid2]: paidSession(sid2, { binding: hash }) } }));
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  const granted = await handlePaywallRequest(
    req(`/api/checkout/success?session_id=${sid2}`, { headers: { cookie: `__Host-securegrc_checkout=${binding}` } }),
  );
  console.error = original;
  assert.equal(granted.status, 303);
  assert.match(granted.headers.get("set-cookie") || "", /__Host-securegrc_guides=/);
  assert.equal(lines.join("\n").includes("buyer@example.com"), false);
  assert.ok(failed.store);
});

test("missing amount_total is rejected at redemption", async () => {
  resetHarness();
  const sid = "cs_test_noamountxxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { session: { amount_total: null } }) } }));
  const res = await handlePaywallRequest(req(`/api/checkout/success?session_id=${sid}`));
  assert.equal(res.status, 402);
});

test("price change does not lock out an existing buyer", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_pricechangex";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entp", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "entp" });
  process.env.STRIPE_PRICE_ID = "price_changed";
  process.env.PAYWALL_EXPECTED_AMOUNT = "4900";
  const res = await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  assert.equal(res.status, 200);
  assert.equal(await store.get(`revoke:${sid}`), null);
});

test("refund webhook immediately denies later premium views", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_refundviewxx";
  const stripe = fakeStripe({ sessions: { [sid]: { ...paidSession(sid), payment_intent_id: "pi_refund" } } });
  setStripeForTests(stripe);
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entr", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "entr" });
  const before = await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  assert.equal(before.status, 200);
  const event = {
    id: "evt_refund_view",
    livemode: false,
    type: "charge.refunded",
    data: { object: { payment_intent: "pi_refund" } },
  };
  const hook = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": "valid" }, body: JSON.stringify(event) }),
  );
  assert.equal(hook.status, 200);
  const after = await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  assert.equal(after.status, 401);
});

test("duplicate successful webhook stays idempotent", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_duphookxxxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: { ...paidSession(sid), payment_intent_id: "pi_dup" } } }));
  const event = {
    id: "evt_dup",
    livemode: false,
    type: "charge.refunded",
    data: { object: { payment_intent: "pi_dup" } },
  };
  const first = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": "valid" }, body: JSON.stringify(event) }),
  );
  const second = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": "valid" }, body: JSON.stringify(event) }),
  );
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(JSON.parse(await second.text()).duplicate, true);
  assert.ok(await store.get(`revoke:${sid}`));
});

test("dispute webhook revokes access", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_disputhookxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: { ...paidSession(sid), payment_intent_id: "pi_dispute" } } }));
  const event = {
    id: "evt_dispute",
    livemode: false,
    type: "charge.dispute.created",
    data: { object: { payment_intent: "pi_dispute" } },
  };
  const res = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": "valid" }, body: JSON.stringify(event) }),
  );
  assert.equal(res.status, 200);
  assert.ok(await store.get(`revoke:${sid}`));
});

test("real Stripe constructEvent rejects a raw-body mismatch and a stale timestamp", async () => {
  resetHarness();
  const Stripe = (await import("stripe")).default;
  const stripe = new Stripe("sk_test_dummy");
  setStripeForTests(stripe);
  const payload = JSON.stringify({
    id: "evt_real",
    object: "event",
    livemode: false,
    type: "ping",
    data: { object: {} },
  });
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const ok = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": header }, body: payload }),
  );
  assert.equal(ok.status, 200);
  const mismatch = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": header }, body: `${payload} ` }),
  );
  assert.equal(mismatch.status, 400);
  const stale = stripe.webhooks.generateTestHeaderString({
    payload,
    secret,
    timestamp: Math.floor(Date.now() / 1000) - 400,
  });
  const staleRes = await handlePaywallRequest(
    req("/api/webhook", { method: "POST", headers: { "stripe-signature": stale }, body: payload }),
  );
  assert.equal(staleRes.status, 400);
});

test("concurrent magic-link use grants access once", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_magicconcxxx";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entmc", accessExp: null }), 1000);
  const token = "B".repeat(43);
  const { createHash } = await import("node:crypto");
  await store.setNx(`magic:${createHash("sha256").update(token).digest("hex")}`, JSON.stringify({ sid }), 900);
  const csrf = issueCsrf();
  const headers = {
    origin: "https://www.securegrc.io",
    "content-type": "application/x-www-form-urlencoded",
    cookie: `__Host-securegrc_csrf=${csrf}`,
  };
  const [a, b] = await Promise.all([
    handlePaywallRequest(req("/api/restore/verify", { method: "POST", headers, body: `csrf=${csrf}&token=${token}` })),
    handlePaywallRequest(req("/api/restore/verify", { method: "POST", headers, body: `csrf=${csrf}&token=${token}` })),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [303, 400]);
});

test("a new restore email invalidates the previous unused link", async () => {
  const sid = "cs_test_magicrotatex";
  const { emails } = resetHarness(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  const csrf = issueCsrf();
  const headers = {
    origin: "https://www.securegrc.io",
    "content-type": "application/x-www-form-urlencoded",
    cookie: `__Host-securegrc_csrf=${csrf}`,
  };
  await handlePaywallRequest(req("/api/restore", { method: "POST", headers, body: `csrf=${csrf}&email=buyer@example.com` }));
  const firstUrl = emails[0].url;
  await handlePaywallRequest(req("/api/restore", { method: "POST", headers, body: `csrf=${csrf}&email=buyer@example.com` }));
  const firstToken = new URL(firstUrl).searchParams.get("token");
  const verify = await handlePaywallRequest(
    req("/api/restore/verify", { method: "POST", headers, body: `csrf=${csrf}&token=${firstToken}` }),
  );
  assert.equal(verify.status, 400);
});

test("restore after refund is denied", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_restorerefund";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { refunded: true }) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entrr", accessExp: null }), 1000);
  const token = "C".repeat(43);
  const { createHash } = await import("node:crypto");
  await store.setNx(`magic:${createHash("sha256").update(token).digest("hex")}`, JSON.stringify({ sid }), 900);
  const csrf = issueCsrf();
  const res = await handlePaywallRequest(
    req("/api/restore/verify", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&token=${token}`,
    }),
  );
  assert.equal(res.status, 400);
});

test("restore rate limits keep a uniform response", async () => {
  const sid = "cs_test_restorelimit";
  const { emails } = resetHarness(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  const csrf = issueCsrf();
  const headers = {
    origin: "https://www.securegrc.io",
    "content-type": "application/x-www-form-urlencoded",
    cookie: `__Host-securegrc_csrf=${csrf}`,
  };
  let last;
  for (let i = 0; i < 4; i += 1) {
    last = await handlePaywallRequest(
      req("/api/restore", { method: "POST", headers, body: `csrf=${csrf}&email=buyer@example.com` }),
    );
    assert.equal(last.status, 200);
  }
  assert.equal(emails.length, 3);
  for (let i = 0; i < 11; i += 1) {
    last = await handlePaywallRequest(
      req("/api/restore", {
        method: "POST",
        headers: { ...headers, "x-forwarded-for": "203.0.113.9" },
        body: `csrf=${csrf}&email=other@example.com`,
      }),
    );
  }
  assert.equal(last.status, 200);
  assert.match(await last.text(), /If that email has a purchase/);
});

test("preview checkout and restore links use the preview origin", async () => {
  const sid = "cs_test_previewlinkx";
  const stripe = fakeStripe({ sessions: { [sid]: paidSession(sid) } });
  const { emails } = resetHarness(stripe);
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "securegrcwebsite-preview.vercel.app";
  const csrf = issueCsrf();
  const checkout = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        origin: "https://securegrcwebsite-preview.vercel.app",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(checkout.status, 303);
  assert.match(stripe.lastCreate.success_url, /^https:\/\/securegrcwebsite-preview\.vercel\.app\//);
  assert.match(stripe.lastCreate.cancel_url, /^https:\/\/securegrcwebsite-preview\.vercel\.app\//);
  await handlePaywallRequest(
    req("/api/restore", {
      method: "POST",
      headers: {
        origin: "https://securegrcwebsite-preview.vercel.app",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&email=buyer@example.com`,
    }),
  );
  assert.match(emails[0].url, /^https:\/\/securegrcwebsite-preview\.vercel\.app\/api\/restore\/verify/);
});

test("live placeholder content blocks checkout and the offer flag", async () => {
  resetHarness();
  process.env.PAYWALL_STRIPE_LIVEMODE = "true";
  setContentLoaderForTests(async () => "PREMIUM_EDITION_PLACEHOLDER");
  const csrf = issueCsrf();
  const checkout = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(checkout.status, 503);
  const offer = await handlePaywallRequest(req("/api/offer"));
  assert.equal(JSON.parse(await offer.text()).salesEnabled, false);
});

test("Buy form is present and enabled when sales are on", async () => {
  const { applyBuyState } = await import("../scripts/apply-buy-state.mjs");
  const source = await readFile(new URL("../what-is-a-cbom/index.html", import.meta.url), "utf8");
  const enabled = applyBuyState(source, true);
  assert.match(enabled, /<form method="post" action="\/api\/checkout" class="paywall-form" data-buy>/);
  assert.equal(enabled.includes('data-buy hidden'), false);
  assert.match(enabled, /<button class="btn" type="submit">Buy the four-guide bundle<\/button>/);
  assert.equal(enabled.includes('type="submit" disabled'), false);
  const disabled = applyBuyState(source, false);
  assert.match(disabled, /Coming soon/);
  assert.match(disabled, /<button class="btn" type="submit" disabled>Buy the four-guide bundle<\/button>/);
});

test("no rendered public page contains a founder marker", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
  const hits = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if ([".git", "node_modules", "private", "dist", "tests", "lib", "api", "scripts"].includes(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (/\.(html|txt|xml|js)$/.test(entry.name)) {
        const text = await readFile(full, "utf8");
        if (text.includes("FOUNDER TO CONFIRM")) hits.push(path.relative(root, full));
      }
    }
  }
  await walk(root);
  const { spawnSync } = await import("node:child_process");
  const built = spawnSync(process.execPath, ["scripts/build-public.mjs"], { cwd: root, encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  async function walkDist(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walkDist(full);
      else if (/\.(html|txt|xml|js)$/.test(entry.name)) {
        const text = await readFile(full, "utf8");
        if (text.includes("FOUNDER TO CONFIRM")) hits.push(path.relative(root, full));
      }
    }
  }
  await walkDist(path.join(root, "dist"));
  assert.deepEqual(hits, []);
});

test("checkout without JavaScript redirects to Stripe Checkout", async () => {
  resetHarness();
  const res = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "consent=yes&guide=what-is-a-cbom&csrf=",
    }),
  );
  assert.equal(res.status, 303);
  assert.match(res.headers.get("location"), /^https:\/\/checkout\.stripe\.com\//);
});

test("checkout never redirects to a host other than checkout.stripe.com", async () => {
  const stripe = fakeStripe();
  stripe.checkout.sessions.create = async (params) => {
    stripe.lastCreate = params;
    return { id: "cs_test_created", url: "https://evil.example/pay" };
  };
  resetHarness(stripe);
  const csrf = issueCsrf();
  const res = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&consent=yes&guide=what-is-a-cbom`,
    }),
  );
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("location"), null);
});

test("checkout refuses to start when confirmation email is not configured", async () => {
  resetHarness();
  delete process.env.RESEND_API_KEY;
  const res = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://www.securegrc.io", "content-type": "application/x-www-form-urlencoded" },
      body: "consent=yes&guide=what-is-a-cbom",
    }),
  );
  assert.equal(res.status, 503);
});

test("checkout fails closed when the Stripe price does not match", async () => {
  resetHarness(fakeStripe({ unit_amount: 100 }));
  const res = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "https://www.securegrc.io", "content-type": "application/x-www-form-urlencoded" },
      body: "consent=yes&guide=what-is-a-cbom",
    }),
  );
  assert.equal(res.status, 503);
});

test("Stripe outage uses a bounded grace period and a revocation still wins", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_gracexxxxxx";
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entg", accessExp: null }), 1000);
  const signed = signAccessCookie({ sid, eid: "entg" });
  const cookie = `__Host-securegrc_guides=${signed.token}`;
  await store.set(
    `paycache:${sid}`,
    JSON.stringify({ revoked: false, checkedAt: Math.floor(Date.now() / 1000) - 700 }),
    90000,
  );
  const stripe = fakeStripe({ sessions: { [sid]: paidSession(sid) } });
  stripe.checkout.sessions.retrieve = async () => {
    throw new Error("stripe_down");
  };
  setStripeForTests(stripe);
  const within = await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/", { headers: { cookie } }));
  assert.equal(within.status, 200);
  await store.set(
    `paycache:${sid}`,
    JSON.stringify({ revoked: false, checkedAt: Math.floor(Date.now() / 1000) - 25 * 3600 }),
    90000,
  );
  const expired = await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/", { headers: { cookie } }));
  assert.equal(expired.status, 503);
  await store.setNx(`revoke:${sid}`, "1", 1000);
  const revoked = await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/", { headers: { cookie } }));
  assert.equal(revoked.status, 401);
});

test("restore honours a recorded revocation and the session price", async () => {
  const { store } = resetHarness();
  const sid = "cs_test_restorerevok";
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entrv", accessExp: null, amount: 2900, currency: "gbp" }), 1000);
  await store.setNx(`revoke:${sid}`, "1", 1000);
  const token = "D".repeat(43);
  const { createHash } = await import("node:crypto");
  await store.setNx(`magic:${createHash("sha256").update(token).digest("hex")}`, JSON.stringify({ sid }), 900);
  const csrf = issueCsrf();
  const headers = {
    origin: "https://www.securegrc.io",
    "content-type": "application/x-www-form-urlencoded",
    cookie: `__Host-securegrc_csrf=${csrf}`,
  };
  const revoked = await handlePaywallRequest(
    req("/api/restore/verify", { method: "POST", headers, body: `csrf=${csrf}&token=${token}` }),
  );
  assert.equal(revoked.status, 400);

  const sid2 = "cs_test_restoreprice";
  resetHarness();
  const harness = resetHarness();
  setStripeForTests(
    fakeStripe({ sessions: { [sid2]: paidSession(sid2, { session: { amount_total: 100, currency: "usd" } }) } }),
  );
  await harness.store.setNx(`magic:${createHash("sha256").update(token).digest("hex")}`, JSON.stringify({ sid: sid2 }), 900);
  const priced = await handlePaywallRequest(
    req("/api/restore/verify", { method: "POST", headers, body: `csrf=${csrf}&token=${token}` }),
  );
  assert.equal(priced.status, 400);
});

test("restore resends a missing purchase confirmation", async () => {
  const sid = "cs_test_confirmresnd";
  const { store, emails } = resetHarness(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entrs", accessExp: null, amount: 2900, currency: "gbp" }), 1000);
  await store.set(`confirm:${sid}`, JSON.stringify({ status: "failed" }), 1000);
  const token = "E".repeat(43);
  const { createHash } = await import("node:crypto");
  await store.setNx(`magic:${createHash("sha256").update(token).digest("hex")}`, JSON.stringify({ sid }), 900);
  const csrf = issueCsrf();
  const res = await handlePaywallRequest(
    req("/api/restore/verify", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&token=${token}`,
    }),
  );
  assert.equal(res.status, 303);
  assert.equal(emails.some((email) => String(email.subject || "").includes("purchase")), true);
  assert.equal(JSON.parse(await store.get(`confirm:${sid}`)).status, "sent");
});

test("restore still works after the catalogue price changes", async () => {
  const sid = "cs_test_restorepriceA";
  const { store } = resetHarness(fakeStripe({ sessions: { [sid]: paidSession(sid) } }));
  const binding = "bindtokenbindtokenbind";
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(binding).digest("hex");
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { binding: hash }) } }));
  const bought = await handlePaywallRequest(
    req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie: `__Host-securegrc_checkout=${binding}` } }),
  );
  assert.equal(bought.status, 303);
  const recorded = JSON.parse(await store.get(`redeem:${sid}`));
  assert.equal(recorded.priceId, "price_test_guides");
  process.env.STRIPE_PRICE_ID = "price_new_guides";
  process.env.PAYWALL_EXPECTED_AMOUNT = "4900";
  const token = "F".repeat(43);
  await store.setNx(`magic:${createHash("sha256").update(token).digest("hex")}`, JSON.stringify({ sid }), 900);
  const csrf = issueCsrf();
  const restored = await handlePaywallRequest(
    req("/api/restore/verify", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "content-type": "application/x-www-form-urlencoded",
        cookie: `__Host-securegrc_csrf=${csrf}`,
      },
      body: `csrf=${csrf}&token=${token}`,
    }),
  );
  assert.equal(restored.status, 303);
  assert.match(restored.headers.get("set-cookie") || "", /__Host-securegrc_guides=/);
});

test("Stripe grace hours are capped at 72", async () => {
  const { store } = resetHarness();
  process.env.PAYWALL_STRIPE_GRACE_HOURS = "100";
  const sid = "cs_test_gracecapxxxx";
  await store.setNx(`redeem:${sid}`, JSON.stringify({ eid: "entcap", accessExp: null }), 1000);
  await store.set(
    `paycache:${sid}`,
    JSON.stringify({ revoked: false, checkedAt: Math.floor(Date.now() / 1000) - 80 * 3600 }),
    90000,
  );
  const stripe = fakeStripe({ sessions: { [sid]: paidSession(sid) } });
  stripe.checkout.sessions.retrieve = async () => {
    throw new Error("stripe_down");
  };
  setStripeForTests(stripe);
  const signed = signAccessCookie({ sid, eid: "entcap" });
  const lines = [];
  const original = console.error;
  console.error = (...args) => lines.push(args.join(" "));
  const res = await handlePaywallRequest(
    req("/guides/premium/what-is-a-cbom/", { headers: { cookie: `__Host-securegrc_guides=${signed.token}` } }),
  );
  console.error = original;
  assert.equal(res.status, 503);
  assert.equal(lines.join("\n").includes("paywall_stripe_grace_hours_clamped"), true);
  assert.equal(lines.join("\n").includes("buyer@example.com"), false);
});

test("concurrent confirmation sends happen once", async () => {
  const { emails } = resetHarness();
  const sid = "cs_test_confirmrace";
  const binding = "bindtokenbindtokenbind";
  const { createHash } = await import("node:crypto");
  const hash = createHash("sha256").update(binding).digest("hex");
  setStripeForTests(fakeStripe({ sessions: { [sid]: paidSession(sid, { binding: hash }) } }));
  const cookie = `__Host-securegrc_checkout=${binding}`;
  await Promise.all([
    handlePaywallRequest(req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie } })),
    handlePaywallRequest(req(`/api/checkout/success?session_id=${sid}`, { headers: { cookie } })),
  ]);
  assert.equal(emails.filter((email) => String(email.subject || "").includes("purchase")).length, 1);
});

test("checkout CSRF rejects Origin null, bad Referer and cross-site fetches", async () => {
  resetHarness();
  const body = "consent=yes&guide=what-is-a-cbom";
  const nullOrigin = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: { origin: "null", "content-type": "application/x-www-form-urlencoded" },
      body,
    }),
  );
  assert.equal(nullOrigin.status, 403);
  const refererOk = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        referer: "https://www.securegrc.io/what-is-a-cbom/",
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    }),
  );
  assert.equal(refererOk.status, 303);
  assert.match(refererOk.headers.get("location"), /^https:\/\/checkout\.stripe\.com\//);
  const badReferer = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        referer: "https://evil.example/checkout",
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    }),
  );
  assert.equal(badReferer.status, 403);
  const crossSite = await handlePaywallRequest(
    req("/api/checkout", {
      method: "POST",
      headers: {
        origin: "https://www.securegrc.io",
        "sec-fetch-site": "cross-site",
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    }),
  );
  assert.equal(crossSite.status, 403);
  const get = await handlePaywallRequest(req("/api/checkout"));
  assert.equal(get.status, 405);
});

test("CSP allows Stripe Checkout form posts and gated responses stay no-store", async () => {
  const vercel = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const csp = vercel.headers[0].headers.find((header) => header.key === "Content-Security-Policy").value;
  assert.match(csp, /form-action 'self' https:\/\/checkout\.stripe\.com/);
  resetHarness();
  const res = await handlePaywallRequest(req("/guides/premium/what-is-a-cbom/"));
  assert.match(res.headers.get("cache-control"), /private, no-store/);
});
