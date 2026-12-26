import { z } from "zod";
import { getStripeRuntimeConfig, PaymentConfigError } from "./env.js";
import { getStripeClient } from "./stripe.js";
import { getSupabaseAdmin } from "./supabaseAdmin.js";
import { createCheckoutService } from "./checkoutService.js";
import { createRefundService } from "./refundService.js";

const ALLOWED_VIEWS = new Set([
  "overview",
  "transactions",
  "chargebacks",
  "fraud",
  "reconciliation",
  "emails",
]);

const reviewFraudSchema = z.object({
  action: z.literal("review_fraud_alert"),
  alertId: z.string().uuid(),
  decision: z.enum(["approved", "confirmed_fraud", "dismissed"]),
  note: z.string().trim().min(10).max(1000),
});

const chargebackEvidenceSchema = z.object({
  action: z.literal("submit_chargeback_evidence"),
  disputeId: z.string().regex(/^dp_[A-Za-z0-9_]+$/),
  evidenceText: z.string().trim().min(20).max(2000),
  productDescription: z.string().trim().max(500).optional(),
});

const reconcileSessionSchema = z.object({
  action: z.literal("reconcile_session"),
  sessionId: z.string().regex(/^cs_(test|live)_[A-Za-z0-9_]+$/),
});

const adminRefundSchema = z.object({
  action: z.literal("issue_admin_refund"),
  orderId: z.string().uuid(),
  reason: z.string().trim().min(10).max(1000),
});

export function createAdminPaymentsService({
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

  async function getDashboardData({ view = "overview", mode = null, limit = 30 }) {
    const cleanView = ALLOWED_VIEWS.has(view) ? view : "overview";
    const cleanMode = mode === "sandbox" || mode === "live" ? mode : null;
    const admin = resolveAdmin();

    const { data, error } = await admin.rpc("payments_admin_dashboard", {
      p_view: cleanView,
      p_mode: cleanMode,
      p_limit: Math.min(100, Math.max(1, Number(limit) || 30)),
    });
    if (error) {
      throw new Error(`Admin dashboard query failed: ${error.message}`);
    }

    let activeMode = "sandbox";
    let cardEnabled = false;
    try {
      const cfg = getStripeRuntimeConfig(env);
      activeMode = cfg.mode || "sandbox";
      cardEnabled = cfg.configured;
    } catch {
      // Keep safe defaults.
    }

    return {
      view: cleanView,
      activeMode,
      cardEnabled,
      data: data || {},
    };
  }

  async function handleAdminAction({ actor, body }) {
    const admin = resolveAdmin();
    const action = body?.action;

    if (action === "review_fraud_alert") {
      const parsed = reviewFraudSchema.safeParse(body);
      if (!parsed.success) {
        const err = new Error("Provide a valid decision and a review note (at least 10 characters).");
        err.status = 400;
        throw err;
      }
      const { data, error } = await admin.rpc("payments_review_fraud_alert", {
        p_alert_id: parsed.data.alertId,
        p_admin_id: actor.userId,
        p_decision: parsed.data.decision,
        p_note: parsed.data.note,
      });
      if (error) {
        const err = new Error(error.message || "Could not review fraud alert.");
        err.status = 409;
        throw err;
      }
      return { success: true, result: data };
    }

    if (action === "submit_chargeback_evidence") {
      const parsed = chargebackEvidenceSchema.safeParse(body);
      if (!parsed.success) {
        const err = new Error("Provide a valid dispute ID and at least 20 characters of evidence.");
        err.status = 400;
        throw err;
      }
      const { stripe } = resolveStripe();
      const updated = await stripe.disputes.update(parsed.data.disputeId, {
        evidence: {
          uncategorized_text: parsed.data.evidenceText,
          ...(parsed.data.productDescription
            ? { product_description: parsed.data.productDescription }
            : {}),
        },
        submit: true,
      });
      await admin.rpc("payments_record_chargeback_evidence", {
        p_dispute_id: parsed.data.disputeId,
        p_admin_id: actor.userId,
        p_summary: parsed.data.evidenceText,
      });
      return {
        success: true,
        disputeId: updated.id,
        status: updated.status,
      };
    }

    if (action === "reconcile_session") {
      const parsed = reconcileSessionSchema.safeParse(body);
      if (!parsed.success) {
        const err = new Error("Provide a valid Stripe Checkout Session ID.");
        err.status = 400;
        throw err;
      }
      const checkoutService = createCheckoutService({ env, stripeClient, supabaseAdmin: admin });
      const synced = await checkoutService.getCheckoutStatus({
        actor,
        sessionId: parsed.data.sessionId,
      });
      return { success: true, session: synced };
    }

    if (action === "issue_admin_refund") {
      const parsed = adminRefundSchema.safeParse(body);
      if (!parsed.success) {
        const err = new Error("Provide an order ID and refund explanation (at least 10 characters).");
        err.status = 400;
        throw err;
      }
      const refundService = createRefundService({ env, stripeClient, supabaseAdmin: admin });
      return refundService.processCardRefund({
        actor,
        body: {
          orderId: parsed.data.orderId,
          kind: "admin_refund",
          reason: parsed.data.reason,
        },
      });
    }

    const err = new Error("Unknown admin payment action.");
    err.status = 400;
    throw err;
  }

  return {
    getDashboardData,
    handleAdminAction,
  };
}
