import { z } from "zod";
import {
  getStripeRuntimeConfig,
  PaymentConfigError,
  resolveSafeAppUrl,
} from "./env.js";
import {
  extract3DSStatus,
  extractChargeId,
  getStripeClient,
  verifyStripeWebhookEvent,
} from "./stripe.js";
import { getSupabaseAdmin } from "./supabaseAdmin.js";
import { createDepositService } from "./depositService.js";
import { extractStripeRadarRisk, scorePaymentRisk } from "./fraud.js";
import { dispatchPaymentEmail } from "./email.js";
import {
  checkRateLimit,
  extractClientIp,
  hashTelemetry,
  sha256Hex,
} from "./security.js";

const checkoutBodySchema = z.object({
  listingId: z.string().uuid(),
  packageIndex: z.number().int().min(0).max(500).nullable().optional(),
  packageLabel: z.string().trim().min(1).max(200).nullable().optional(),
  expectedPrice: z.number().finite().positive().max(100_000).optional(),
  checkoutKey: z.string().uuid(),
});

const STRIPE_SESSION_ID_RE = /^cs_(test|live)_[A-Za-z0-9_]+$/;

const CLIENT_SAFE_RPC_ERRORS = {
  "Invalid checkout request": { status: 400, message: "Invalid checkout request." },
  "Account unavailable": { status: 403, message: "Your account is unavailable for checkout." },
  "Checkout session already closed": {
    status: 409,
    message: "This checkout attempt already closed. Start a new checkout.",
  },
  "Offer unavailable": { status: 409, message: "This offer is no longer available." },
  "Seller wallet unavailable": {
    status: 409,
    message: "This seller cannot accept payments yet.",
  },
  "Package changed": {
    status: 409,
    message: "The package changed. Return to the listing and select it again.",
  },
  "Price changed": {
    status: 409,
    message: "The offer price changed. Refresh the page to see the latest total.",
  },
  "Out of stock": { status: 409, message: "This offer is out of stock." },
  "Insufficient wallet balance": {
    status: 409,
    message: "Your sandbox wallet balance is insufficient. Deposit funds first or pay by card.",
  },
};

const SAFE_FAILURE_MESSAGES = {
  authentication_required: "3D Secure authentication was required and not completed.",
  card_declined: "Your card was declined by the issuing bank.",
  expired_card: "Your card has expired.",
  incorrect_cvc: "The card security code (CVC) was incorrect.",
  insufficient_funds: "Your card has insufficient funds.",
  processing_error: "Your card could not be processed. Please try again.",
};

function mapRpcError(error) {
  const mapped = CLIENT_SAFE_RPC_ERRORS[error?.message];
  if (mapped) {
    const err = new Error(mapped.message);
    err.status = mapped.status;
    err.code = "CHECKOUT_REJECTED";
    return err;
  }
  const err = new Error("Unable to initialize card checkout right now.");
  err.status = 500;
  err.code = "CHECKOUT_ERROR";
  return err;
}

export function sanitizeStripeFailureMessage(paymentIntent) {
  const lastErr = paymentIntent?.last_payment_error;
  if (!lastErr) return "Payment could not be completed.";
  const code = lastErr.decline_code || lastErr.code;
  if (code && SAFE_FAILURE_MESSAGES[code]) {
    return SAFE_FAILURE_MESSAGES[code];
  }
  return "Your card payment could not be completed. No funds were captured.";
}

export function createCheckoutService({
  env = process.env,
  stripeClient = null,
  supabaseAdmin = null,
} = {}) {
  function resolveStripe() {
    const cfg = getStripeRuntimeConfig(env);
    if (stripeClient) {
      if (!cfg.configured) {
        throw new PaymentConfigError("Stripe payments are not configured on this server.");
      }
      return { stripe: stripeClient, config: cfg };
    }
    return getStripeClient(env);
  }

  function resolveAdmin() {
    return supabaseAdmin || getSupabaseAdmin(env);
  }

  const depositService = createDepositService({ env, stripeClient, supabaseAdmin });

  function getPublicPaymentConfig() {
    try {
      const cfg = getStripeRuntimeConfig(env);
      return {
        cardEnabled: cfg.configured,
        walletEnabled: true,
        mode: cfg.mode || "sandbox",
        threeDSPolicy: cfg.threeDSPolicy,
        depositLimits: cfg.depositLimits,
        publishableKeyConfigured: cfg.publishableKeyConfigured,
      };
    } catch {
      return {
        cardEnabled: false,
        walletEnabled: true,
        mode: "sandbox",
        threeDSPolicy: "automatic",
        depositLimits: { minUsd: 5, maxUsd: 1000 },
        publishableKeyConfigured: false,
      };
    }
  }

  async function issueAutomaticRefund({ stripe, paymentIntentId, reason, mode }) {
    if (!paymentIntentId) return null;
    try {
      const refund = await stripe.refunds.create(
        {
          payment_intent: paymentIntentId,
          reason: "requested_by_customer",
          metadata: {
            arcane_auto_refund: "true",
            arcane_reason: String(reason || "inventory_unavailable"),
            arcane_mode: mode,
          },
        },
        {
          idempotencyKey: `auto_refund_${mode}_${paymentIntentId}_${reason || "conflict"}`,
        },
      );
      return refund;
    } catch (err) {
      console.error("Automatic Stripe refund failed:", {
        paymentIntentId,
        reason,
        message: err?.message,
      });
      return null;
    }
  }

  async function finalizeVerifiedCheckoutSession({ stripe, admin, mode, session }) {
    if (!session?.id || session.payment_status !== "paid") {
      return { status: "pending" };
    }

    let paymentIntentObj = null;
    let paymentIntentId =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id || null;

    if (typeof session.payment_intent === "object" && session.payment_intent) {
      paymentIntentObj = session.payment_intent;
    } else if (paymentIntentId) {
      try {
        paymentIntentObj = await stripe.paymentIntents.retrieve(paymentIntentId, {
          expand: ["latest_charge"],
        });
      } catch (err) {
        console.error("Failed to retrieve PaymentIntent for 3DS check:", err?.message);
      }
    }

    const chargeId = extractChargeId(paymentIntentObj);
    const threeDSStatus = extract3DSStatus(paymentIntentObj);
    const amountCents = Number(session.amount_total ?? paymentIntentObj?.amount_received ?? 0);
    const currency = String(session.currency || paymentIntentObj?.currency || "usd").toUpperCase();

    const { data, error } = await admin.rpc("payments_finalize_card_order", {
      p_stripe_session_id: session.id,
      p_payment_intent_id: paymentIntentId,
      p_charge_id: chargeId,
      p_amount_cents: amountCents,
      p_currency: currency,
      p_mode: mode,
      p_3ds_status: threeDSStatus,
    });

    if (error) {
      throw new Error(`Order finalization failed: ${error.message}`);
    }

    if (data?.status === "refund_required") {
      const refund = await issueAutomaticRefund({
        stripe,
        paymentIntentId: data.payment_intent_id || paymentIntentId,
        reason: data.reason,
        mode,
      });

      if (refund) {
        await admin.rpc("payments_mark_session_status", {
          p_stripe_session_id: session.id,
          p_payment_intent_id: paymentIntentId,
          p_status: "refunded",
          p_failure_code: data.reason || "inventory_unavailable",
          p_failure_message:
            "The listing became unavailable during payment. Your card was automatically refunded.",
          p_3ds_status: threeDSStatus,
        });
      }

      return {
        status: "refunded",
        reason: data.reason,
        refundId: refund?.id || null,
      };
    }

    if (data?.status === "completed") {
      const radarRisk = extractStripeRadarRisk(paymentIntentObj);
      if (radarRisk) {
        try {
          await admin.rpc("payments_record_fraud_alert", {
            p_user: data.buyer_id,
            p_session_id: null,
            p_order_id: data.order_id,
            p_mode: mode,
            p_risk_score: radarRisk.score,
            p_risk_level: radarRisk.level,
            p_flags: radarRisk.flags,
            p_action_taken: radarRisk.action,
          });
        } catch {
          // Best-effort fraud log
        }
      }

      await dispatchPaymentEmail({
        admin,
        userId: data.buyer_id,
        mode,
        template: "payment_verified",
        payload: {
          orderId: data.order_id,
          amountUsd: Number(data.amount_usd ?? amountCents / 100),
          threeDSStatus,
        },
        env,
      }).catch(() => {});

      if (data.seller_id) {
        await dispatchPaymentEmail({
          admin,
          userId: data.seller_id,
          mode,
          template: "seller_new_order",
          payload: {
            orderId: data.order_id,
            amountUsd: Number(data.amount_usd ?? amountCents / 100),
          },
          env,
        }).catch(() => {});
      }
    }

    return data || { status: "completed" };
  }

  async function createCardCheckout({ actor, body, req }) {
    const parsed = checkoutBodySchema.safeParse(body);
    if (!parsed.success) {
      const err = new Error("Invalid checkout parameters.");
      err.status = 400;
      err.code = "VALIDATION_ERROR";
      throw err;
    }

    const ip = extractClientIp(req);
    const userLimit = checkRateLimit("checkout_user", actor.userId, 15, 10 * 60_000);
    if (!userLimit.allowed) {
      const err = new Error("Too many checkout attempts. Please wait a few minutes.");
      err.status = 429;
      err.code = "RATE_LIMITED";
      err.retryAfterSec = userLimit.retryAfterSec;
      throw err;
    }
    if (ip) {
      const ipLimit = checkRateLimit("checkout_ip", ip, 30, 10 * 60_000);
      if (!ipLimit.allowed) {
        const err = new Error("Too many checkout attempts from this network.");
        err.status = 429;
        err.code = "RATE_LIMITED";
        err.retryAfterSec = ipLimit.retryAfterSec;
        throw err;
      }
    }

    const { stripe, config } = resolveStripe();
    const admin = resolveAdmin();
    const appBaseUrl = resolveSafeAppUrl(req, env);
    const input = parsed.data;
    const ipHash = hashTelemetry(ip, env);
    const uaHash = hashTelemetry(req?.headers?.["user-agent"], env);

    // Pre-checkout multi-signal fraud detection (non-fatal if migration 0011 not yet applied).
    let riskAssessment = { score: 0, level: "low", flags: [], blocked: false, force3DS: false };
    try {
      const { data: signals } = await admin.rpc("payments_fraud_signals", {
        p_user: actor.userId,
        p_ip_hash: ipHash,
        p_mode: config.mode,
      });
      if (signals) {
        riskAssessment = scorePaymentRisk({
          amountUsd: input.expectedPrice || 0,
          signals,
          kind: "order",
        });
      }
    } catch {
      // Allow graceful operation if fraud RPC is unavailable during rolling deploy.
    }

    if (riskAssessment.blocked) {
      try {
        await admin.rpc("payments_record_fraud_alert", {
          p_user: actor.userId,
          p_session_id: null,
          p_order_id: null,
          p_mode: config.mode,
          p_risk_score: riskAssessment.score,
          p_risk_level: "blocked",
          p_flags: riskAssessment.flags,
          p_action_taken: "blocked",
        });
      } catch {
        // Best-effort fraud log
      }
      const err = new Error(
        "This payment was blocked by automated security checks. Contact support for assistance.",
      );
      err.status = 403;
      err.code = "FRAUD_BLOCKED";
      throw err;
    }

    const { data: prepared, error: prepareError } = await admin.rpc(
      "payments_prepare_card_checkout",
      {
        p_buyer: actor.userId,
        p_listing: input.listingId,
        p_package: input.packageIndex ?? null,
        p_label: input.packageLabel ?? null,
        p_expected_price: input.expectedPrice ?? null,
        p_checkout_key: input.checkoutKey,
        p_mode: config.mode,
        p_ip_hash: ipHash,
        p_ua_hash: uaHash,
      },
    );

    if (prepareError || !prepared) {
      throw mapRpcError(prepareError);
    }

    if (prepared.state === "already_ordered") {
      return {
        alreadyOrdered: true,
        orderId: prepared.order_id,
        mode: config.mode,
      };
    }

    // Reuse an already-open Stripe Checkout Session to guarantee duplicate payment prevention.
    if (prepared.state === "existing_session" && prepared.stripe_checkout_session_id) {
      const existingStripeSession = await stripe.checkout.sessions.retrieve(
        prepared.stripe_checkout_session_id,
        { expand: ["payment_intent.latest_charge"] },
      );

      if (existingStripeSession.status === "open" && existingStripeSession.url) {
        return {
          url: existingStripeSession.url,
          sessionId: existingStripeSession.id,
          sessionRecordId: prepared.session_record_id,
          mode: config.mode,
          reused: true,
        };
      }

      if (
        existingStripeSession.status === "complete" &&
        existingStripeSession.payment_status === "paid"
      ) {
        const finalized = await finalizeVerifiedCheckoutSession({
          stripe,
          admin,
          mode: config.mode,
          session: existingStripeSession,
        });
        return {
          alreadyOrdered: Boolean(finalized?.order_id),
          orderId: finalized?.order_id || null,
          status: finalized?.status || "completed",
          mode: config.mode,
        };
      }

      await admin.rpc("payments_mark_session_status", {
        p_stripe_session_id: existingStripeSession.id,
        p_payment_intent_id: null,
        p_status: existingStripeSession.status === "expired" ? "expired" : "failed",
        p_failure_code: "session_closed",
        p_failure_message: "Previous checkout session expired. Please start a new checkout.",
        p_3ds_status: null,
      });

      const err = new Error("Your previous checkout session expired. Refresh to try again.");
      err.status = 409;
      err.code = "SESSION_EXPIRED";
      throw err;
    }

    const description = prepared.package_label
      ? `${prepared.listing_title} (${prepared.package_label})`
      : prepared.listing_title;

    const metadata = {
      arcane_kind: "order",
      arcane_mode: config.mode,
      session_record_id: String(prepared.session_record_id),
      checkout_key: String(prepared.checkout_key || input.checkoutKey),
      buyer_id: String(actor.userId),
      seller_id: String(prepared.seller_id || ""),
      listing_id: String(prepared.listing_id || input.listingId),
    };

    const effective3DSPolicy = riskAssessment.force3DS ? "any" : config.threeDSPolicy;
    if (riskAssessment.score >= 25 && prepared.session_record_id) {
      try {
        await admin.rpc("payments_record_fraud_alert", {
          p_user: actor.userId,
          p_session_id: prepared.session_record_id,
          p_order_id: null,
          p_mode: config.mode,
          p_risk_score: riskAssessment.score,
          p_risk_level: riskAssessment.level,
          p_flags: riskAssessment.flags,
          p_action_taken: riskAssessment.action,
        });
      } catch {
        // Best-effort fraud log
      }
    }

    const expiresAtUnix = Math.floor(Date.now() / 1000) + 2100; // 35 minutes (safe margin above Stripe's 30m minimum)
    let stripeSession;
    try {
      stripeSession = await stripe.checkout.sessions.create(
        {
          mode: "payment",
          allowed_payment_method_types: ["card"],
          payment_method_options: {
            card: {
              request_three_d_secure: effective3DSPolicy,
            },
          },
          client_reference_id: String(prepared.session_record_id),
          customer_email: actor.email || undefined,
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: "usd",
                unit_amount: Number(prepared.amount_cents),
                product_data: {
                  name: String(prepared.listing_title || "Marketplace Order").slice(0, 120),
                  description: String(description || "TradeShield Escrow Protected Order").slice(
                    0,
                    250,
                  ),
                },
              },
            },
          ],
          payment_intent_data: {
            description: `Arcane Bazaar Order · ${String(description || "").slice(0, 160)}`,
            metadata,
          },
          metadata,
          expires_at: expiresAtUnix,
          success_url: `${appBaseUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${appBaseUrl}/payment/cancel?session_id={CHECKOUT_SESSION_ID}&listing_id=${encodeURIComponent(
            String(prepared.listing_id || input.listingId),
          )}`,
        },
        {
          idempotencyKey: `checkout_${config.mode}_${actor.userId}_${input.checkoutKey}`,
        },
      );
    } catch (stripeErr) {
      if (prepared.session_record_id) {
        await admin
          .from("payment_sessions")
          .update({
            status: "failed",
            failure_code: String(stripeErr?.code || stripeErr?.type || "stripe_error").slice(0, 120),
            failure_message: "Unable to initialize Stripe Checkout session.",
            updated_at: new Date().toISOString(),
          })
          .eq("id", prepared.session_record_id)
          .is("stripe_checkout_session_id", null);
      }
      throw stripeErr;
    }

    const paymentIntentId =
      typeof stripeSession.payment_intent === "string"
        ? stripeSession.payment_intent
        : stripeSession.payment_intent?.id || null;

    await admin.rpc("payments_attach_stripe_session", {
      p_session_record_id: prepared.session_record_id,
      p_stripe_session_id: stripeSession.id,
      p_stripe_payment_intent_id: paymentIntentId,
      p_expires_at: stripeSession.expires_at
        ? new Date(stripeSession.expires_at * 1000).toISOString()
        : new Date(expiresAtUnix * 1000).toISOString(),
    });

    return {
      url: stripeSession.url,
      sessionId: stripeSession.id,
      sessionRecordId: prepared.session_record_id,
      mode: config.mode,
      threeDSPolicy: config.threeDSPolicy,
      reused: false,
    };
  }

  async function getCheckoutStatus({ actor, sessionId }) {
    const cleanId = String(sessionId || "").trim();
    if (!STRIPE_SESSION_ID_RE.test(cleanId)) {
      const err = new Error("Invalid payment session identifier.");
      err.status = 400;
      err.code = "INVALID_SESSION_ID";
      throw err;
    }

    const admin = resolveAdmin();
    const { data: row, error } = await admin
      .from("payment_sessions")
      .select(
        "id,user_id,kind,payment_mode,listing_id,package_label,order_id,amount_usd,currency,status,three_d_secure_status,failure_message,stripe_checkout_session_id,completed_at,created_at",
      )
      .eq("stripe_checkout_session_id", cleanId)
      .maybeSingle();

    if (error || !row) {
      const err = new Error("Payment session not found.");
      err.status = 404;
      err.code = "SESSION_NOT_FOUND";
      throw err;
    }

    if (row.user_id !== actor.userId && actor.role !== "admin") {
      const err = new Error("You do not have access to this payment session.");
      err.status = 403;
      err.code = "FORBIDDEN";
      throw err;
    }

    // If still pending (e.g. buyer returned before webhook arrived), reconcile safely against Stripe.
    if (["created", "pending", "requires_action"].includes(row.status)) {
      try {
        const { stripe, config } = resolveStripe();
        if (config.mode === row.payment_mode) {
          const stripeSession = await stripe.checkout.sessions.retrieve(cleanId, {
            expand: ["payment_intent.latest_charge"],
          });

          if (stripeSession.payment_status === "paid" && row.kind === "order") {
            await finalizeVerifiedCheckoutSession({
              stripe,
              admin,
              mode: config.mode,
              session: stripeSession,
            });
          } else if (stripeSession.payment_status === "paid" && row.kind === "deposit") {
            await depositService.finalizeVerifiedDepositSession({
              stripe,
              admin,
              mode: config.mode,
              session: stripeSession,
            });
          } else if (stripeSession.status === "expired") {
            await admin.rpc("payments_mark_session_status", {
              p_stripe_session_id: cleanId,
              p_payment_intent_id: null,
              p_status: "expired",
              p_failure_code: "session_expired",
              p_failure_message: "The checkout session expired before payment completed.",
              p_3ds_status: null,
            });
          }

          const { data: refreshed } = await admin
            .from("payment_sessions")
            .select(
              "id,user_id,kind,payment_mode,listing_id,package_label,order_id,amount_usd,currency,status,three_d_secure_status,failure_message,stripe_checkout_session_id,completed_at,created_at",
            )
            .eq("id", row.id)
            .maybeSingle();

          if (refreshed) {
            return formatClientSession(refreshed);
          }
        }
      } catch (syncErr) {
        console.error("Stripe status sync skipped:", syncErr?.message);
      }
    }

    return formatClientSession(row);
  }

  async function markCancelledSession({ actor, sessionId }) {
    const cleanId = String(sessionId || "").trim();
    if (!STRIPE_SESSION_ID_RE.test(cleanId)) {
      return { cancelled: false };
    }
    const admin = resolveAdmin();
    const { data: row } = await admin
      .from("payment_sessions")
      .select("id,user_id,status,payment_mode")
      .eq("stripe_checkout_session_id", cleanId)
      .maybeSingle();

    if (!row || row.user_id !== actor.userId) {
      return { cancelled: false };
    }

    if (["created", "pending", "requires_action"].includes(row.status)) {
      try {
        const { stripe, config } = resolveStripe();
        if (config.mode === row.payment_mode) {
          await stripe.checkout.sessions.expire(cleanId).catch(() => {});
        }
      } catch {
        // Ignore if session already expired or Stripe unavailable.
      }
      await admin.rpc("payments_mark_session_status", {
        p_stripe_session_id: cleanId,
        p_payment_intent_id: null,
        p_status: "cancelled",
        p_failure_code: "buyer_cancelled",
        p_failure_message: "Checkout was cancelled before payment completed.",
        p_3ds_status: null,
      });
      return { cancelled: true };
    }

    return { cancelled: false, status: row.status };
  }

  async function handleStripeWebhook({ rawBody, signature }) {
    const { stripe, config } = resolveStripe();
    const admin = resolveAdmin();

    const event = verifyStripeWebhookEvent(rawBody, signature, {
      stripe,
      webhookSecret: config.webhookSecret,
      mode: config.mode,
    });

    const payloadHash = sha256Hex(rawBody);
    const { data: dedup, error: dedupError } = await admin.rpc(
      "payments_record_webhook_event",
      {
        p_event_id: event.id,
        p_mode: config.mode,
        p_event_type: event.type,
        p_payload_hash: payloadHash,
      },
    );

    if (dedupError) {
      throw new Error(`Webhook deduplication failed: ${dedupError.message}`);
    }

    if (dedup?.duplicate && dedup.status === "processed") {
      return { received: true, duplicate: true, eventType: event.type };
    }

    try {
      let result = { handled: false };

      switch (event.type) {
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded": {
          const session = event.data.object;
          const kind = session?.metadata?.arcane_kind || "order";
          if (kind === "order" && session.payment_status === "paid") {
            result = await finalizeVerifiedCheckoutSession({
              stripe,
              admin,
              mode: config.mode,
              session,
            });
          } else if (kind === "deposit" && session.payment_status === "paid") {
            result = await depositService.finalizeVerifiedDepositSession({
              stripe,
              admin,
              mode: config.mode,
              session,
            });
          } else {
            result = { handled: false, skipped: true };
          }
          break;
        }

        case "checkout.session.async_payment_failed": {
          const session = event.data.object;
          await admin.rpc("payments_mark_session_status", {
            p_stripe_session_id: session.id,
            p_payment_intent_id:
              typeof session.payment_intent === "string"
                ? session.payment_intent
                : session.payment_intent?.id || null,
            p_status: "failed",
            p_failure_code: "async_payment_failed",
            p_failure_message: "Your payment failed verification. Please try again.",
            p_3ds_status: null,
          });
          result = { handled: true, status: "failed" };
          break;
        }

        case "checkout.session.expired": {
          const session = event.data.object;
          await admin.rpc("payments_mark_session_status", {
            p_stripe_session_id: session.id,
            p_payment_intent_id:
              typeof session.payment_intent === "string"
                ? session.payment_intent
                : session.payment_intent?.id || null,
            p_status: "expired",
            p_failure_code: "session_expired",
            p_failure_message: "The checkout session expired before payment completed.",
            p_3ds_status: null,
          });
          result = { handled: true, status: "expired" };
          break;
        }

        case "payment_intent.payment_failed": {
          const pi = event.data.object;
          await admin.rpc("payments_mark_session_status", {
            p_stripe_session_id: null,
            p_payment_intent_id: pi.id,
            p_status: "failed",
            p_failure_code: pi.last_payment_error?.decline_code || pi.last_payment_error?.code || "payment_failed",
            p_failure_message: sanitizeStripeFailureMessage(pi),
            p_3ds_status: extract3DSStatus(pi),
          });
          result = { handled: true, status: "failed" };
          break;
        }

        case "payment_intent.canceled": {
          const pi = event.data.object;
          await admin.rpc("payments_mark_session_status", {
            p_stripe_session_id: null,
            p_payment_intent_id: pi.id,
            p_status: "cancelled",
            p_failure_code: pi.cancellation_reason || "canceled",
            p_failure_message: "Payment was cancelled before completion.",
            p_3ds_status: null,
          });
          result = { handled: true, status: "cancelled" };
          break;
        }

        case "charge.refunded": {
          const charge = event.data.object;
          const latestRefundId = charge.refunds?.data?.[0]?.id || null;
          const { data: syncRes, error: syncErr } = await admin.rpc(
            "payments_sync_stripe_refund",
            {
              p_charge_id: charge.id || null,
              p_payment_intent_id:
                typeof charge.payment_intent === "string"
                  ? charge.payment_intent
                  : charge.payment_intent?.id || null,
              p_stripe_refund_id: latestRefundId,
              p_mode: config.mode,
            },
          );
          if (syncErr) throw new Error(`Refund sync failed: ${syncErr.message}`);
          result = { handled: true, refundSync: syncRes };
          break;
        }

        case "charge.dispute.created":
        case "charge.dispute.updated":
        case "charge.dispute.closed": {
          const dispute = event.data.object;
          const chargeId =
            typeof dispute.charge === "string"
              ? dispute.charge
              : dispute.charge?.id || null;
          const piId =
            typeof dispute.payment_intent === "string"
              ? dispute.payment_intent
              : dispute.payment_intent?.id || null;
          const { data: holdRes, error: holdErr } = await admin.rpc(
            "payments_apply_stripe_dispute_hold",
            {
              p_charge_id: chargeId,
              p_payment_intent_id: piId,
              p_dispute_id: dispute.id,
              p_dispute_status: dispute.status,
              p_reason: dispute.reason || "chargeback",
            },
          );
          if (holdErr) throw new Error(`Dispute hold update failed: ${holdErr.message}`);

          try {
            await admin.rpc("payments_upsert_chargeback", {
              p_dispute_id: dispute.id,
              p_order_id: holdRes?.order_id || null,
              p_mode: config.mode,
              p_charge_id: chargeId,
              p_payment_intent_id: piId,
              p_amount_cents: Number(dispute.amount || 0),
              p_currency: String(dispute.currency || "usd").toUpperCase(),
              p_reason: dispute.reason || "chargeback",
              p_status: dispute.status || "needs_response",
              p_evidence_due_by: dispute.evidence_details?.due_by
                ? new Date(dispute.evidence_details.due_by * 1000).toISOString()
                : null,
            });
          } catch {
            // Best-effort chargeback log
          }

          if (event.type === "charge.dispute.created" && holdRes?.seller_id) {
            await dispatchPaymentEmail({
              admin,
              userId: holdRes.seller_id,
              mode: config.mode,
              template: "chargeback_alert",
              payload: {
                orderId: holdRes.order_id,
                disputeId: dispute.id,
                reason: dispute.reason,
              },
              env,
            }).catch(() => {});
          }

          result = { handled: true, dispute: holdRes };
          break;
        }

        case "account.updated": {
          const acct = event.data.object;
          const { data: syncAcct, error: acctErr } = await admin.rpc(
            "payments_sync_connect_account_webhook",
            {
              p_stripe_account_id: acct.id,
              p_mode: config.mode,
              p_details_submitted: Boolean(acct.details_submitted),
              p_charges_enabled: Boolean(acct.charges_enabled),
              p_payouts_enabled: Boolean(acct.payouts_enabled),
              p_requirements_due: acct.requirements?.currently_due || [],
            },
          );
          if (acctErr) throw new Error(`Connect account sync failed: ${acctErr.message}`);
          result = { handled: true, connectAccount: syncAcct };
          break;
        }

        case "transfer.reversed": {
          const transfer = event.data.object;
          await admin.rpc("payments_sync_payout_webhook", {
            p_stripe_transfer_id: transfer.id || null,
            p_stripe_payout_id: null,
            p_status: "reversed",
            p_failure_message: "Stripe transfer was reversed.",
          });
          result = { handled: true, payoutStatus: "reversed" };
          break;
        }

        case "payout.paid":
        case "payout.failed": {
          const payout = event.data.object;
          const mappedStatus = event.type === "payout.paid" ? "paid" : "failed";
          await admin.rpc("payments_sync_payout_webhook", {
            p_stripe_transfer_id: payout.metadata?.arcane_transfer_id || null,
            p_stripe_payout_id: payout.id || null,
            p_status: mappedStatus,
            p_failure_message:
              event.type === "payout.failed"
                ? payout.failure_message || "Bank payout failed."
                : null,
          });
          result = { handled: true, payoutStatus: mappedStatus };
          break;
        }

        default: {
          result = { handled: false, ignored: true };
          break;
        }
      }

      await admin.rpc("payments_complete_webhook_event", {
        p_event_id: event.id,
        p_status: result.ignored ? "ignored" : "processed",
        p_error: null,
      });

      return { received: true, duplicate: false, eventType: event.type, result };
    } catch (err) {
      try {
        await admin.rpc("payments_complete_webhook_event", {
          p_event_id: event.id,
          p_status: "failed",
          p_error: err?.message || "Webhook handler failure",
        });
      } catch {
        // Best-effort webhook failure log
      }
      throw err;
    }
  }

  async function placeSandboxWalletOrder({ actor, body, req }) {
    const parsed = checkoutBodySchema.safeParse(body);
    if (!parsed.success) {
      const err = new Error("Invalid wallet order parameters.");
      err.status = 400;
      err.code = "VALIDATION_ERROR";
      throw err;
    }

    const { config } = resolveStripe();
    if (config.mode !== "sandbox") {
      const err = new Error("Sandbox wallet checkout is disabled in production.");
      err.status = 403;
      err.code = "SANDBOX_ONLY";
      throw err;
    }

    const ip = extractClientIp(req);
    const userLimit = checkRateLimit("checkout_user", actor.userId, 15, 10 * 60_000);
    if (!userLimit.allowed) {
      const err = new Error("Too many checkout attempts. Please wait a few minutes.");
      err.status = 429;
      err.code = "RATE_LIMITED";
      err.retryAfterSec = userLimit.retryAfterSec;
      throw err;
    }
    if (ip) {
      const ipLimit = checkRateLimit("checkout_ip", ip, 30, 10 * 60_000);
      if (!ipLimit.allowed) {
        const err = new Error("Too many checkout attempts from this network.");
        err.status = 429;
        err.code = "RATE_LIMITED";
        err.retryAfterSec = ipLimit.retryAfterSec;
        throw err;
      }
    }

    const admin = resolveAdmin();
    const input = parsed.data;
    const { data: orderId, error } = await admin.rpc(
      "payments_place_sandbox_wallet_order",
      {
        p_buyer: actor.userId,
        p_listing: input.listingId,
        p_package: input.packageIndex ?? null,
        p_label: input.packageLabel ?? null,
        p_price: input.expectedPrice,
        p_key: input.checkoutKey,
      },
    );

    if (error || !orderId) {
      throw mapRpcError(error);
    }

    return {
      success: true,
      orderId,
      mode: "sandbox",
    };
  }

  return {
    getPublicPaymentConfig,
    createCardCheckout,
    placeSandboxWalletOrder,
    getCheckoutStatus,
    markCancelledSession,
    handleStripeWebhook,
  };
}

function formatClientSession(row) {
  return {
    id: row.id,
    kind: row.kind,
    mode: row.payment_mode,
    status: row.status,
    orderId: row.order_id,
    listingId: row.listing_id,
    packageLabel: row.package_label,
    amountUsd: Number(row.amount_usd),
    currency: row.currency,
    threeDSStatus: row.three_d_secure_status,
    failureMessage: row.failure_message,
    completedAt: row.completed_at,
    createdAt: row.created_at,
  };
}
