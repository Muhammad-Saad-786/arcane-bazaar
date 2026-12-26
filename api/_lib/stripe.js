import Stripe from "stripe";
import { getStripeRuntimeConfig, PaymentConfigError } from "./env.js";

let cachedSecretFingerprint = "";
let cachedStripe = null;

export function getStripeClient(env = process.env) {
  const cfg = getStripeRuntimeConfig(env);
  if (!cfg.configured) {
    throw new PaymentConfigError("Stripe payments are not configured on this server.");
  }

  const fingerprint = `${cfg.mode}:${cfg.secretKey.slice(0, 12)}:${cfg.secretKey.slice(-8)}`;
  if (cachedStripe && cachedSecretFingerprint === fingerprint) {
    return { stripe: cachedStripe, config: cfg };
  }

  cachedSecretFingerprint = fingerprint;
  cachedStripe = new Stripe(cfg.secretKey, {
    maxNetworkRetries: 2,
    timeout: 15_000,
    appInfo: {
      name: "Arcane Bazaar Payments",
      version: "1.0.0",
    },
  });

  return { stripe: cachedStripe, config: cfg };
}

export function verifyStripeWebhookEvent(rawBody, signature, { stripe, webhookSecret, mode }) {
  if (!webhookSecret) {
    throw new PaymentConfigError(
      "Stripe webhook secret is not configured.",
      "WEBHOOK_SECRET_MISSING",
    );
  }
  if (!signature || typeof signature !== "string") {
    const err = new Error("Missing Stripe-Signature header.");
    err.status = 400;
    err.code = "MISSING_SIGNATURE";
    throw err;
  }
  if (!rawBody || (Buffer.isBuffer(rawBody) && rawBody.length === 0)) {
    const err = new Error("Empty webhook payload.");
    err.status = 400;
    err.code = "EMPTY_PAYLOAD";
    throw err;
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch {
    const err = new Error("Webhook signature verification failed.");
    err.status = 400;
    err.code = "INVALID_SIGNATURE";
    throw err;
  }

  const expectedLiveMode = mode === "live";
  if (typeof event.livemode === "boolean" && event.livemode !== expectedLiveMode) {
    const err = new Error("Webhook livemode does not match server Stripe mode.");
    err.status = 400;
    err.code = "WEBHOOK_MODE_MISMATCH";
    throw err;
  }

  return event;
}

export function extract3DSStatus(paymentIntent) {
  if (!paymentIntent || typeof paymentIntent !== "object") return null;

  const latestCharge =
    paymentIntent.latest_charge && typeof paymentIntent.latest_charge === "object"
      ? paymentIntent.latest_charge
      : paymentIntent.charges?.data?.[0];

  const threeDS = latestCharge?.payment_method_details?.card?.three_d_secure;
  if (threeDS?.result) {
    return String(threeDS.result);
  }
  if (threeDS?.authentication_flow) {
    return String(threeDS.authentication_flow);
  }

  const lastError = paymentIntent.last_payment_error;
  if (lastError?.code === "authentication_required") {
    return "authentication_required";
  }
  if (lastError?.decline_code === "authentication_required") {
    return "authentication_required";
  }

  return null;
}

export function extractChargeId(paymentIntent) {
  if (!paymentIntent || typeof paymentIntent !== "object") return null;
  if (typeof paymentIntent.latest_charge === "string") return paymentIntent.latest_charge;
  if (paymentIntent.latest_charge?.id) return paymentIntent.latest_charge.id;
  if (paymentIntent.charges?.data?.[0]?.id) return paymentIntent.charges.data[0].id;
  return null;
}
