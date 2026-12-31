import Stripe from "stripe";

let injected = null;
let client = null;

export function setStripeForTests(stripe) {
  injected = stripe;
}

export function getStripe() {
  if (injected) return injected;
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error("stripe_unconfigured");
  }
  if (!client) {
    client = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return client;
}

export function validSessionId(id) {
  return typeof id === "string" && /^cs_(test|live)_[A-Za-z0-9]+$/.test(id) && id.length <= 66;
}
