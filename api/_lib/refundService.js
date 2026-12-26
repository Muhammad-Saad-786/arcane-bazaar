import { z } from "zod";
import { getStripeRuntimeConfig, PaymentConfigError } from "./env.js";
import { getStripeClient } from "./stripe.js";
import { getSupabaseAdmin } from "./supabaseAdmin.js";
import { dispatchPaymentEmail } from "./email.js";
import { checkRateLimit } from "./security.js";

const refundBodySchema = z.object({
  orderId: z.string().uuid(),
  kind: z.enum(["cancel", "dispute_refund", "admin_refund"]),
  reason: z.string().trim().min(1).max(1000),
  seenStatements: z.number().int().min(0).max(1000).optional(),
});

const CLIENT_SAFE_REFUND_ERRORS = {
  "Invalid refund request": { status: 400, message: "Invalid refund request." },
  "Reason required": { status: 400, message: "Please provide a reason for the refund." },
  "Decision required": {
    status: 400,
    message: "Provide an explanation of at least 10 characters.",
  },
  "Account unavailable": { status: 403, message: "Your account is unavailable for this action." },
  "Order unavailable": { status: 404, message: "Order unavailable." },
  "Order is not a Stripe card payment": {
    status: 400,
    message: "This order was not paid by Stripe card.",
  },
  "Payment mode mismatch": {
    status: 409,
    message: "This order belongs to a different payment environment (sandbox vs live).",
  },
  "Refund already in progress": {
    status: 409,
    message: "A refund is already in progress for this order.",
  },
  "Order requires review": {
    status: 409,
    message: "This order cannot be automatically refunded in its current escrow state.",
  },
  "Chargeback hold active": {
    status: 409,
    message: "An active card chargeback is open. Resolve via Stripe dispute management.",
  },
  "Funding review required": {
    status: 409,
    message: "Payment funding records require manual review before refunding.",
  },
  "Order state changed": {
    status: 409,
    message: "The order state changed. Refresh your orders before trying again.",
  },
  "Review unavailable": { status: 403, message: "Verified staff access is required." },
  "Case changed": {
    status: 409,
    message: "The dispute case changed. Refresh and review the latest statements.",
  },
};

function mapRefundRpcError(error) {
  const mapped = CLIENT_SAFE_REFUND_ERRORS[error?.message];
  if (mapped) {
    const err = new Error(mapped.message);
    err.status = mapped.status;
    err.code = "REFUND_REJECTED";
    return err;
  }
  const err = new Error("Unable to process refund right now.");
  err.status = 500;
  err.code = "REFUND_ERROR";
  return err;
}

export function createRefundService({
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

  async function processCardRefund({ actor, body }) {
    const parsed = refundBodySchema.safeParse(body);
    if (!parsed.success) {
      const err = new Error("Invalid refund parameters.");
      err.status = 400;
      err.code = "VALIDATION_ERROR";
      throw err;
    }

    const { orderId, kind, reason, seenStatements } = parsed.data;

    // Admin actions require verified AAL2 MFA admin session (matching arcane_safety.is_reviewer()).
    if (kind === "dispute_refund" || kind === "admin_refund") {
      if (actor.role !== "admin" || actor.aal !== "aal2" || !actor.mfaEnrolled) {
        const err = new Error("Verified staff two-factor access is required.");
        err.status = 403;
        err.code = "ADMIN_AAL2_REQUIRED";
        throw err;
      }
    }

    const limit = checkRateLimit("refund_actor", actor.userId, 15, 10 * 60_000);
    if (!limit.allowed) {
      const err = new Error("Too many refund requests. Please wait a few minutes.");
      err.status = 429;
      err.code = "RATE_LIMITED";
      err.retryAfterSec = limit.retryAfterSec;
      throw err;
    }

    const { stripe, config } = resolveStripe();
    const admin = resolveAdmin();

    // Phase 1: Atomically lock order & reserve refund record in PostgreSQL.
    const { data: reserved, error: reserveErr } = await admin.rpc(
      "payments_reserve_card_refund",
      {
        p_order: orderId,
        p_actor: actor.userId,
        p_actor_role: actor.role,
        p_kind: kind,
        p_reason: reason,
        p_seen_statements: seenStatements ?? null,
        p_mode: config.mode,
      },
    );

    if (reserveErr || !reserved) {
      throw mapRefundRpcError(reserveErr);
    }

    if (reserved.state === "already_refunded") {
      return {
        success: true,
        alreadyRefunded: true,
        orderId,
        refundId: reserved.stripe_refund_id,
        mode: config.mode,
      };
    }

    // Phase 2: Issue idempotent Stripe Refund back to original payment card.
    let stripeRefund;
    try {
      stripeRefund = await stripe.refunds.create(
        {
          payment_intent: reserved.payment_intent_id,
          amount: Number(reserved.amount_cents),
          reason: "requested_by_customer",
          metadata: {
            arcane_order_id: String(orderId),
            arcane_refund_kind: kind,
            arcane_mode: config.mode,
            arcane_actor_id: String(actor.userId),
          },
        },
        {
          idempotencyKey: `refund_${config.mode}_${orderId}`,
        },
      );
    } catch (stripeErr) {
      // Unlock reservation on Stripe failure so legitimate retry is possible.
      try {
        await admin.rpc("payments_fail_card_refund", {
          p_order: orderId,
          p_error: stripeErr?.message || "Stripe refund call failed",
        });
      } catch {
        // Best-effort unlock
      }

      const err = new Error(
        "Stripe could not complete the card refund right now. Please try again shortly.",
      );
      err.status = 502;
      err.code = "STRIPE_REFUND_FAILED";
      throw err;
    }

    // Phase 3: Finalize order, escrow, dispute & inventory state atomically.
    const { data: finalized, error: finalizeErr } = await admin.rpc(
      "payments_finalize_card_refund",
      {
        p_order: orderId,
        p_stripe_refund_id: stripeRefund.id,
        p_actor: actor.userId,
        p_kind: kind,
        p_reason: reason,
      },
    );

    if (finalizeErr) {
      console.error("Refund finalized at Stripe but DB finalize errored:", {
        orderId,
        refundId: stripeRefund.id,
        message: finalizeErr.message,
      });
      throw new Error("Refund was issued at Stripe; order synchronization is pending.");
    }

    await dispatchPaymentEmail({
      admin,
      userId: finalized?.buyer_id || reserved.buyer_id,
      mode: config.mode,
      template: "order_refunded",
      payload: {
        orderId,
        refundId: stripeRefund.id,
        amountUsd: Number(finalized?.amount_usd ?? reserved.amount_usd),
        reason,
      },
      env,
    }).catch(() => {});

    return {
      success: true,
      orderId,
      refundId: stripeRefund.id,
      refundStatus: stripeRefund.status,
      amountUsd: Number(finalized?.amount_usd ?? reserved.amount_usd),
      mode: config.mode,
    };
  }

  return {
    processCardRefund,
  };
}
