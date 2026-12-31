import { allowedPriceIds, expectedAmount, expectedCurrency, expectedLivemode } from "./config.js";
import { getStore } from "./store.js";
import { getStripe } from "./stripe-client.js";

export async function loadPrice() {
  const stripe = getStripe();
  const price = await stripe.prices.retrieve(process.env.STRIPE_PRICE_ID);
  if (
    !price ||
    price.id !== process.env.STRIPE_PRICE_ID ||
    price.type !== "one_time" ||
    price.unit_amount !== expectedAmount() ||
    price.currency !== expectedCurrency() ||
    price.active === false
  ) {
    throw new Error("price_invalid");
  }
  return price;
}

export async function inspectPaidSession(sessionId) {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["line_items.data.price", "payment_intent.latest_charge"],
  });
  const price = await loadPrice();
  const lineItems = session.line_items?.data || [];
  const item = lineItems[0];
  const itemPriceId = typeof item?.price === "string" ? item.price : item?.price?.id;
  const paymentIntent = session.payment_intent;
  const charge =
    paymentIntent && typeof paymentIntent === "object" ? paymentIntent.latest_charge : null;
  const refunded =
    (charge && typeof charge === "object" && (charge.refunded || charge.amount_refunded > 0)) || false;
  const disputed = charge && typeof charge === "object" && Boolean(charge.disputed);
  const created = Number(session.created || 0);
  const ageSeconds = Math.floor(Date.now() / 1000) - created;
  const amountOk = session.amount_total === expectedAmount();

  const ok =
    session.payment_status === "paid" &&
    session.mode === "payment" &&
    session.status === "complete" &&
    session.livemode === expectedLivemode() &&
    itemPriceId === process.env.STRIPE_PRICE_ID &&
    session.currency === price.currency &&
    session.currency === expectedCurrency() &&
    amountOk &&
    lineItems.length === 1 &&
    item?.quantity === 1 &&
    !refunded &&
    !disputed;

  return {
    ok,
    session,
    price,
    email: session.customer_details?.email || session.customer_email || null,
    ageSeconds,
    refunded,
    disputed,
  };
}

function sessionPriceId(session) {
  const item = session.line_items?.data?.[0];
  return typeof item?.price === "string" ? item.price : item?.price?.id;
}

export async function inspectSessionForRestore(sessionId, redemption) {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["line_items.data.price", "payment_intent.latest_charge"],
  });
  const paymentIntent = session.payment_intent;
  const charge =
    paymentIntent && typeof paymentIntent === "object" ? paymentIntent.latest_charge : null;
  const refunded =
    (charge && typeof charge === "object" && (charge.refunded || charge.amount_refunded > 0)) || false;
  const disputed = charge && typeof charge === "object" && Boolean(charge.disputed);
  const priceId = sessionPriceId(session);
  const recorded = redemption && (redemption.priceId || redemption.amount != null || redemption.currency);
  const priceOk = recorded
    ? (!redemption.priceId || priceId === redemption.priceId) &&
      (redemption.amount == null || session.amount_total === redemption.amount) &&
      (!redemption.currency || session.currency === redemption.currency)
    : allowedPriceIds().has(priceId) && session.currency === expectedCurrency();
  const ok =
    session.payment_status === "paid" &&
    session.mode === "payment" &&
    session.status === "complete" &&
    session.livemode === expectedLivemode() &&
    (!session.metadata?.product || session.metadata.product === "guides-bundle") &&
    priceOk &&
    !refunded &&
    !disputed;
  return {
    ok,
    session,
    email: session.customer_details?.email || session.customer_email || null,
    refunded,
    disputed,
  };
}

export async function inspectRefundState(sessionId) {
  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId, {
    expand: ["payment_intent.latest_charge"],
  });
  const paymentIntent = session.payment_intent;
  const charge =
    paymentIntent && typeof paymentIntent === "object" ? paymentIntent.latest_charge : null;
  const refunded =
    (charge && typeof charge === "object" && (charge.refunded || charge.amount_refunded > 0)) || false;
  const disputed = charge && typeof charge === "object" && Boolean(charge.disputed);
  return {
    session,
    refunded,
    disputed,
    revoked: Boolean(refunded || disputed),
    email: session.customer_details?.email || session.customer_email || null,
  };
}

export async function findPaidPurchaseByEmail(email) {
  const stripe = getStripe();
  const customers = await stripe.customers.list({ email, limit: 10 });
  for (const customer of customers.data) {
    const sessions = await stripe.checkout.sessions.list({
      customer: customer.id,
      status: "complete",
      limit: 20,
    });
    for (const session of sessions.data) {
      const raw = await getStore().get(`redeem:${session.id}`);
      const redemption = raw ? (typeof raw === "string" ? JSON.parse(raw) : raw) : null;
      const restored = await inspectSessionForRestore(session.id, redemption);
      if (restored.ok) return restored;
    }
  }
  return null;
}
