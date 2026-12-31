import { createMemoryStore, setStoreForTests } from "../lib/paywall/store.js";
import { setContentLoaderForTests } from "../lib/paywall/content-source.js";
import { setStripeForTests } from "../lib/paywall/stripe-client.js";
import { setEmailAdapterForTests } from "../lib/paywall/email.js";

export const SECRET = "a".repeat(64);
export const CSRF = "b".repeat(64);
export const PRICE = "price_test_guides";
export const BODY = "PREMIUM_TEST_BODY";

export function applyEnv(overrides = {}) {
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: "rk_test_dummy",
    STRIPE_PRICE_ID: PRICE,
    STRIPE_WEBHOOK_SECRET: "whsec_test",
    PAYWALL_COOKIE_SECRET: SECRET,
    PAYWALL_CSRF_SECRET: CSRF,
    PAYWALL_COOKIE_KID: "k1",
    PAYWALL_CANONICAL_ORIGIN: "https://www.securegrc.io",
    PAYWALL_STRIPE_LIVEMODE: "false",
    PAYWALL_CONTENT_SOURCE: "bundled",
    PAYWALL_REPO_PRIVATE_CONFIRMED: "true",
    PAYWALL_SALES_ENABLED: "true",
    PAYWALL_PRICE_LABEL: "£29",
    PAYWALL_EXPECTED_AMOUNT: "2900",
    PAYWALL_ACCESS_DAYS: "365",
    MONGODB_URI: "mongodb://127.0.0.1:27017",
    MONGODB_DB: "securegrc_paywall_test",
    RESEND_API_KEY: "re_test",
    PAYWALL_EMAIL_FROM: "guides@example.com",
    VERCEL_ENV: "development",
    ...overrides,
  });
}

export function req(url, init = {}) {
  return new Request(`https://www.securegrc.io${url}`, init);
}

export function paidSession(id, extra = {}) {
  return {
    id,
    payment_status: "paid",
    mode: "payment",
    status: "complete",
    livemode: false,
    currency: "gbp",
    amount_total: 2900,
    created: Math.floor(Date.now() / 1000),
    customer_details: { email: extra.email || "buyer@example.com" },
    metadata: {
      binding: extra.binding || "unused",
      guide: "what-is-a-cbom",
      consent: "yes",
      consent_version: "ccr-2013-v1",
      consent_at: new Date().toISOString(),
      product: "guides-bundle",
    },
    line_items: { data: [{ quantity: 1, price: { id: PRICE } }] },
    payment_intent: {
      latest_charge: {
        refunded: Boolean(extra.refunded),
        amount_refunded: extra.refunded ? 2900 : 0,
        disputed: Boolean(extra.disputed),
      },
    },
    ...extra.session,
  };
}

export function fakeStripe(overrides = {}) {
  const sessions = overrides.sessions || {};
  const api = {
    lastCreate: null,
    prices: {
      async retrieve() {
        return {
          id: PRICE,
          type: "one_time",
          currency: overrides.currency || "gbp",
          unit_amount: overrides.unit_amount ?? 2900,
          active: overrides.active !== false,
        };
      },
    },
    checkout: {
      sessions: {
        async create(params) {
          api.lastCreate = params;
          return { id: "cs_test_created", url: "https://checkout.stripe.com/c/pay/cs_test_created" };
        },
        async retrieve(id) {
          if (!sessions[id]) throw new Error("missing_session");
          return sessions[id];
        },
        async list(params = {}) {
          if (params.payment_intent) {
            return { data: Object.values(sessions).filter((s) => s.payment_intent_id === params.payment_intent) };
          }
          return { data: Object.values(sessions) };
        },
      },
    },
    customers: {
      async list({ email }) {
        const match = Object.values(sessions).some((s) => s.customer_details?.email === email);
        return { data: match ? [{ id: "cus_1", email }] : [] };
      },
    },
    webhooks: {
      constructEvent(raw, sig) {
        if (sig !== "valid") throw new Error("bad sig");
        return JSON.parse(raw);
      },
    },
  };
  return api;
}

export function resetHarness(stripe = fakeStripe()) {
  applyEnv();
  const store = createMemoryStore();
  const emails = [];
  setStoreForTests(store);
  setContentLoaderForTests(async () => `<html><body>${BODY}</body></html>`);
  setStripeForTests(stripe);
  setEmailAdapterForTests(async (payload) => {
    emails.push(payload);
  });
  return { store, stripe, emails };
}
