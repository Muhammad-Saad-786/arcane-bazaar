import { z } from "zod";
import {
  getStripeRuntimeConfig,
  PaymentConfigError,
  resolveSafeAppUrl,
} from "./env.js";
import { extract3DSStatus, extractChargeId, getStripeClient } from "./stripe.js";
import { getSupabaseAdmin } from "./supabaseAdmin.js";
import { scorePaymentRisk } from "./fraud.js";
import { dispatchPaymentEmail } from "./email.js";
import { checkRateLimit, extractClientIp, hashTelemetry } from "./security.js";

const depositBodySchema = z.object({
  amountUsd: z
    .number()
    .finite()
    .positive()
    .refine((v) => Math.round(v * 100) / 100 === v, "Amount must have at most 2 decimal places."),
  checkoutKey: z.string().uuid(),
});

const CLIENT_SAFE_DEPOSIT_ERRORS = {
  "Invalid deposit request": { status: 400, message: "Invalid deposit request." },
  "Account unavailable": { status: 403, message: "Your account cannot make deposits right now." },
  "Invalid deposit amount": { status: 400, message: "Enter a valid USD amount." },
  "Amount below minimum deposit": { status: 400, message: "Deposit amount is below the minimum limit." },
  "Amount exceeds maximum deposit": { status: 400, message: "Deposit amount exceeds the maximum limit." },
  "Deposit session already closed": {
    status: 409,
    message: "This deposit attempt already closed. Start a new deposit.",
  },
};

function mapDepositRpcError(error, limits) {
  if (error?.message === "Amount below minimum deposit") {
    const err = new Error(`Minimum wallet deposit is $${limits.minUsd.toFixed(2)} USD.`);
    err.status = 400;
    err.code = "DEPOSIT_BELOW_MIN";
    return err;
  }
  if (error?.message === "Amount exceeds maximum deposit") {
    const err = new Error(`Maximum wallet deposit is $${limits.maxUsd.toFixed(2)} USD.`);
    err.status = 400;
    err.code = "DEPOSIT_ABOVE_MAX";
    return err;
  }
  const mapped = CLIENT_SAFE_DEPOSIT_ERRORS[error?.message];
  if (mapped) {
    const err = new Error(mapped.message);
    err.status = mapped.status;
    err.code = "DEPOSIT_REJECTED";
    return err;
  }
  const err = new Error("Unable to initialize wallet deposit right now.");
  err.status = 500;
  err.code = "DEPOSIT_ERROR";
  return err;
}

export function createDepositService({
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

  async function finalizeVerifiedDepositSession({ stripe, admin, mode, session }) {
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
        console.error("Failed to retrieve PaymentIntent for deposit 3DS check:", err?.message);
      }
    }

    const chargeId = extractChargeId(paymentIntentObj);
    const threeDSStatus = extract3DSStatus(paymentIntentObj);
    const amountCents = Number(session.amount_total ?? paymentIntentObj?.amount_received ?? 0);
    const currency = String(session.currency || paymentIntentObj?.currency || "usd").toUpperCase();

    const { data, error } = await admin.rpc("payments_credit_wallet_deposit", {
      p_stripe_session_id: session.id,
      p_payment_intent_id: paymentIntentId,
      p_charge_id: chargeId,
      p_amount_cents: amountCents,
      p_currency: currency,
      p_mode: mode,
      p_3ds_status: threeDSStatus,
    });

    if (error) {
      throw new Error(`Deposit credit failed: ${error.message}`);
    }

    if (data?.status === "refund_required" && paymentIntentId) {
      try {
        await stripe.refunds.create(
          {
            payment_intent: paymentIntentId,
            reason: "requested_by_customer",
            metadata: {
              arcane_auto_refund: "true",
              arcane_reason: String(data.reason || "amount_mismatch"),
              arcane_mode: mode,
            },
          },
          {
            idempotencyKey: `auto_refund_deposit_${mode}_${paymentIntentId}`,
          },
        );
        await admin.rpc("payments_mark_session_status", {
          p_stripe_session_id: session.id,
          p_payment_intent_id: paymentIntentId,
          p_status: "refunded",
          p_failure_code: data.reason || "amount_mismatch",
          p_failure_message: "Deposit amount mismatch detected. Your payment was automatically refunded.",
          p_3ds_status: threeDSStatus,
        });
      } catch (refundErr) {
        console.error("Automatic deposit refund failed:", refundErr?.message);
      }
      return { status: "refunded", reason: data.reason };
    }

    if (data?.status === "credited") {
      await dispatchPaymentEmail({
        admin,
        userId: data.user_id,
        mode,
        template: "deposit_credited",
        payload: {
          amountUsd: Number(data.amount_usd ?? amountCents / 100),
          newBalance: data.new_balance,
        },
        env,
      }).catch(() => {});
    }

    return data || { status: "credited" };
  }

  async function createWalletDeposit({ actor, body, req }) {
    const parsed = depositBodySchema.safeParse(body);
    if (!parsed.success) {
      const err = new Error("Enter a valid USD deposit amount.");
      err.status = 400;
      err.code = "VALIDATION_ERROR";
      throw err;
    }

    const { stripe, config } = resolveStripe();
    const { minUsd, maxUsd } = config.depositLimits;
    const { amountUsd, checkoutKey } = parsed.data;

    if (amountUsd < minUsd) {
      const err = new Error(`Minimum wallet deposit is $${minUsd.toFixed(2)} USD.`);
      err.status = 400;
      err.code = "DEPOSIT_BELOW_MIN";
      throw err;
    }
    if (amountUsd > maxUsd) {
      const err = new Error(`Maximum wallet deposit is $${maxUsd.toFixed(2)} USD.`);
      err.status = 400;
      err.code = "DEPOSIT_ABOVE_MAX";
      throw err;
    }

    const ip = extractClientIp(req);
    const userLimit = checkRateLimit("deposit_user", actor.userId, 10, 10 * 60_000);
    if (!userLimit.allowed) {
      const err = new Error("Too many deposit attempts. Please wait a few minutes.");
      err.status = 429;
      err.code = "RATE_LIMITED";
      err.retryAfterSec = userLimit.retryAfterSec;
      throw err;
    }
    if (ip) {
      const ipLimit = checkRateLimit("deposit_ip", ip, 20, 10 * 60_000);
      if (!ipLimit.allowed) {
        const err = new Error("Too many deposit attempts from this network.");
        err.status = 429;
        err.code = "RATE_LIMITED";
        err.retryAfterSec = ipLimit.retryAfterSec;
        throw err;
      }
    }

    const admin = resolveAdmin();
    const appBaseUrl = resolveSafeAppUrl(req, env);
    const ipHash = hashTelemetry(ip, env);
    const uaHash = hashTelemetry(req?.headers?.["user-agent"], env);

    let riskAssessment = { score: 0, level: "low", flags: [], blocked: false, force3DS: false };
    try {
      const { data: signals } = await admin.rpc("payments_fraud_signals", {
        p_user: actor.userId,
        p_ip_hash: ipHash,
        p_mode: config.mode,
      });
      if (signals) {
        riskAssessment = scorePaymentRisk({ amountUsd, signals, kind: "deposit" });
      }
    } catch {
      // Allow graceful degradation during rolling migrations.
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
        "This deposit was blocked by automated security checks. Contact support for assistance.",
      );
      err.status = 403;
      err.code = "FRAUD_BLOCKED";
      throw err;
    }

    const { data: prepared, error: prepError } = await admin.rpc(
      "payments_prepare_wallet_deposit",
      {
        p_user: actor.userId,
        p_amount_usd: amountUsd,
        p_min_usd: minUsd,
        p_max_usd: maxUsd,
        p_checkout_key: checkoutKey,
        p_mode: config.mode,
        p_ip_hash: ipHash,
        p_ua_hash: uaHash,
      },
    );

    if (prepError || !prepared) {
      throw mapDepositRpcError(prepError, config.depositLimits);
    }

    if (prepared.state === "already_deposited") {
      return {
        alreadyDeposited: true,
        amountUsd: Number(prepared.amount_usd),
        mode: config.mode,
      };
    }

    if (prepared.state === "existing_session" && prepared.stripe_checkout_session_id) {
      const existing = await stripe.checkout.sessions.retrieve(
        prepared.stripe_checkout_session_id,
        { expand: ["payment_intent.latest_charge"] },
      );

      if (existing.status === "open" && existing.url) {
        return {
          url: existing.url,
          sessionId: existing.id,
          sessionRecordId: prepared.session_record_id,
          mode: config.mode,
          reused: true,
        };
      }

      if (existing.status === "complete" && existing.payment_status === "paid") {
        await finalizeVerifiedDepositSession({
          stripe,
          admin,
          mode: config.mode,
          session: existing,
        });
        return {
          alreadyDeposited: true,
          amountUsd: Number(prepared.amount_usd),
          mode: config.mode,
        };
      }

      await admin.rpc("payments_mark_session_status", {
        p_stripe_session_id: existing.id,
        p_payment_intent_id: null,
        p_status: existing.status === "expired" ? "expired" : "failed",
        p_failure_code: "session_closed",
        p_failure_message: "Previous deposit session expired. Please start a new deposit.",
        p_3ds_status: null,
      });

      const err = new Error("Your previous deposit session expired. Please try again.");
      err.status = 409;
      err.code = "SESSION_EXPIRED";
      throw err;
    }

    const metadata = {
      arcane_kind: "deposit",
      arcane_mode: config.mode,
      session_record_id: String(prepared.session_record_id),
      checkout_key: String(prepared.checkout_key || checkoutKey),
      user_id: String(actor.userId),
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
                  name:
                    config.mode === "sandbox"
                      ? "Arcane Wallet Deposit (Sandbox)"
                      : "Arcane Wallet Deposit",
                  description: `Add $${Number(prepared.amount_usd).toFixed(2)} USD to your Arcane Wallet`,
                },
              },
            },
          ],
          payment_intent_data: {
            description: `Arcane Wallet Deposit · $${Number(prepared.amount_usd).toFixed(2)} USD`,
            metadata,
          },
          metadata,
          expires_at: expiresAtUnix,
          success_url: `${appBaseUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${appBaseUrl}/payment/cancel?session_id={CHECKOUT_SESSION_ID}&kind=deposit`,
        },
        {
          idempotencyKey: `deposit_${config.mode}_${actor.userId}_${checkoutKey}`,
        },
      );
    } catch (stripeErr) {
      if (prepared.session_record_id) {
        await admin
          .from("payment_sessions")
          .update({
            status: "failed",
            failure_code: String(stripeErr?.code || stripeErr?.type || "stripe_error").slice(0, 120),
            failure_message: "Unable to initialize Stripe deposit session.",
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

  return {
    createWalletDeposit,
    finalizeVerifiedDepositSession,
  };
}
