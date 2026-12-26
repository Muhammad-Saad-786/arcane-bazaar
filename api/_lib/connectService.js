import { z } from "zod";
import {
  getStripeRuntimeConfig,
  PaymentConfigError,
  resolveSafeAppUrl,
} from "./env.js";
import { getStripeClient } from "./stripe.js";
import { getSupabaseAdmin } from "./supabaseAdmin.js";
import { dispatchPaymentEmail } from "./email.js";
import { checkRateLimit } from "./security.js";

const withdrawBodySchema = z.object({
  action: z.literal("withdraw"),
  amountUsd: z
    .number()
    .finite()
    .min(10, "Minimum withdrawal is $10.00 USD.")
    .max(50_000)
    .refine((v) => Math.round(v * 100) / 100 === v, "Amount must have at most 2 decimal places."),
});

const CLIENT_SAFE_CONNECT_ERRORS = {
  "Seller verification required": {
    status: 403,
    message: "Verified seller status is required for Stripe Connect payouts.",
  },
  "Stripe payout onboarding incomplete": {
    status: 409,
    message: "Complete Stripe Connect onboarding before requesting a Stripe payout.",
  },
  "Chargeback hold active": {
    status: 409,
    message: "Payouts are temporarily paused while a payment dispute is open.",
  },
  "Withdrawal already pending": {
    status: 409,
    message: "A payout is already processing. Wait for it to finish before starting another.",
  },
  "Insufficient wallet balance": {
    status: 409,
    message: "Insufficient balance in this environment for the requested withdrawal.",
  },
  "Invalid payout amount": {
    status: 400,
    message: "Minimum withdrawal is $10.00 USD.",
  },
};

function mapConnectRpcError(error) {
  const mapped = CLIENT_SAFE_CONNECT_ERRORS[error?.message];
  if (mapped) {
    const err = new Error(mapped.message);
    err.status = mapped.status;
    err.code = "CONNECT_REJECTED";
    return err;
  }
  const err = new Error("Unable to complete payout request right now.");
  err.status = 500;
  err.code = "CONNECT_ERROR";
  return err;
}

export function createConnectService({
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

  async function getConnectStatus({ actor }) {
    const { stripe, config } = resolveStripe();
    const admin = resolveAdmin();

    const { data: account } = await admin
      .from("seller_payout_accounts")
      .select(
        "id,seller_id,payment_mode,stripe_account_id,details_submitted,charges_enabled,payouts_enabled,requirements_due,updated_at",
      )
      .eq("seller_id", actor.userId)
      .eq("payment_mode", config.mode)
      .maybeSingle();

    const { data: payouts } = await admin
      .from("seller_payouts")
      .select(
        "id,payment_mode,method,amount_usd,currency,status,stripe_transfer_id,stripe_payout_id,failure_message,requested_at,completed_at",
      )
      .eq("seller_id", actor.userId)
      .eq("payment_mode", config.mode)
      .order("requested_at", { ascending: false })
      .limit(30);

    if (!account) {
      return {
        mode: config.mode,
        connected: false,
        detailsSubmitted: false,
        chargesEnabled: false,
        payoutsEnabled: false,
        requirementsDue: [],
        payouts: payouts || [],
      };
    }

    // Refresh live onboarding capability status from Stripe when still onboarding.
    let current = account;
    if (!account.payouts_enabled && account.stripe_account_id) {
      try {
        const liveAcct = await stripe.accounts.retrieve(account.stripe_account_id);
        const due = liveAcct?.requirements?.currently_due || [];
        const { data: synced } = await admin.rpc("payments_upsert_connect_account", {
          p_seller: actor.userId,
          p_mode: config.mode,
          p_stripe_account_id: liveAcct.id,
          p_details_submitted: Boolean(liveAcct.details_submitted),
          p_charges_enabled: Boolean(liveAcct.charges_enabled),
          p_payouts_enabled: Boolean(liveAcct.payouts_enabled),
          p_requirements_due: due,
        });
        if (synced) current = synced;
      } catch (err) {
        console.error("Stripe Connect account status refresh skipped:", err?.message);
      }
    }

    return {
      mode: config.mode,
      connected: true,
      detailsSubmitted: Boolean(current.details_submitted),
      chargesEnabled: Boolean(current.charges_enabled),
      payoutsEnabled: Boolean(current.payouts_enabled),
      requirementsDue: Array.isArray(current.requirements_due) ? current.requirements_due : [],
      payouts: payouts || [],
    };
  }

  async function startOnboarding({ actor, req }) {
    const limit = checkRateLimit("connect_onboard", actor.userId, 10, 10 * 60_000);
    if (!limit.allowed) {
      const err = new Error("Too many onboarding requests. Please wait a few minutes.");
      err.status = 429;
      err.code = "RATE_LIMITED";
      err.retryAfterSec = limit.retryAfterSec;
      throw err;
    }

    const { stripe, config } = resolveStripe();
    const admin = resolveAdmin();
    const appBaseUrl = resolveSafeAppUrl(req, env);

    // Check existing mode-isolated Connect account.
    const { data: existing } = await admin
      .from("seller_payout_accounts")
      .select("stripe_account_id")
      .eq("seller_id", actor.userId)
      .eq("payment_mode", config.mode)
      .maybeSingle();

    let stripeAccountId = existing?.stripe_account_id || null;

    if (!stripeAccountId) {
      // Verify seller eligibility BEFORE creating a Stripe Connect Express account.
      const { data: profileRow } = await admin
        .from("profiles")
        .select("role,banned,verified_seller,kyc_verified,kyc_provider")
        .eq("id", actor.userId)
        .maybeSingle();

      const eligible =
        profileRow &&
        profileRow.banned !== true &&
        (profileRow.role === "admin" ||
          (profileRow.role === "seller" &&
            profileRow.verified_seller === true &&
            profileRow.kyc_verified === true &&
            profileRow.kyc_provider === "persona"));

      if (!eligible) {
        const err = new Error(
          "Verified seller KYC status is required before setting up Stripe payouts.",
        );
        err.status = 403;
        err.code = "SELLER_VERIFICATION_REQUIRED";
        throw err;
      }

      const acct = await stripe.accounts.create(
        {
          type: "express",
          email: actor.email || undefined,
          capabilities: {
            transfers: { requested: true },
          },
          business_type: "individual",
          metadata: {
            arcane_seller_id: String(actor.userId),
            arcane_mode: config.mode,
          },
        },
        {
          idempotencyKey: `connect_acct_${config.mode}_${actor.userId}`,
        },
      );

      stripeAccountId = acct.id;

      const { error: upsertErr } = await admin.rpc("payments_upsert_connect_account", {
        p_seller: actor.userId,
        p_mode: config.mode,
        p_stripe_account_id: stripeAccountId,
        p_details_submitted: Boolean(acct.details_submitted),
        p_charges_enabled: Boolean(acct.charges_enabled),
        p_payouts_enabled: Boolean(acct.payouts_enabled),
        p_requirements_due: acct.requirements?.currently_due || [],
      });
      if (upsertErr) throw mapConnectRpcError(upsertErr);
    }

    const link = await stripe.accountLinks.create({
      account: stripeAccountId,
      type: "account_onboarding",
      refresh_url: `${appBaseUrl}/seller-dashboard/revenue?connect=refresh`,
      return_url: `${appBaseUrl}/seller-dashboard/revenue?connect=return`,
    });

    return {
      url: link.url,
      mode: config.mode,
    };
  }

  async function createDashboardLink({ actor }) {
    const { stripe, config } = resolveStripe();
    const admin = resolveAdmin();

    const { data: account } = await admin
      .from("seller_payout_accounts")
      .select("stripe_account_id,payouts_enabled")
      .eq("seller_id", actor.userId)
      .eq("payment_mode", config.mode)
      .maybeSingle();

    if (!account?.stripe_account_id) {
      const err = new Error("Connect your Stripe payout account first.");
      err.status = 404;
      err.code = "CONNECT_NOT_FOUND";
      throw err;
    }

    const loginLink = await stripe.accounts.createLoginLink(account.stripe_account_id);
    return { url: loginLink.url, mode: config.mode };
  }

  async function executeStripeWithdrawal({ actor, body }) {
    const parsed = withdrawBodySchema.safeParse(body);
    if (!parsed.success) {
      const err = new Error(
        parsed.error.issues?.[0]?.message || "Minimum withdrawal is $10.00 USD.",
      );
      err.status = 400;
      err.code = "VALIDATION_ERROR";
      throw err;
    }

    const limit = checkRateLimit("connect_withdraw", actor.userId, 5, 10 * 60_000);
    if (!limit.allowed) {
      const err = new Error("Too many withdrawal attempts. Please wait a few minutes.");
      err.status = 429;
      err.code = "RATE_LIMITED";
      err.retryAfterSec = limit.retryAfterSec;
      throw err;
    }

    const { stripe, config } = resolveStripe();
    const admin = resolveAdmin();

    // Phase 1: Atomically lock & debit seller's mode-isolated wallet balance!
    const { data: reserved, error: reserveErr } = await admin.rpc(
      "payments_reserve_seller_payout",
      {
        p_seller: actor.userId,
        p_amount_usd: parsed.data.amountUsd,
        p_mode: config.mode,
      },
    );

    if (reserveErr || !reserved) {
      throw mapConnectRpcError(reserveErr);
    }

    // Phase 2: Execute idempotent Stripe Connect Transfer to seller's Express account.
    let transfer;
    try {
      transfer = await stripe.transfers.create(
        {
          amount: Number(reserved.amount_cents),
          currency: "usd",
          destination: reserved.stripe_account_id,
          description: `Arcane Bazaar Seller Payout #${String(reserved.payout_id).slice(0, 8)}`,
          metadata: {
            arcane_payout_id: String(reserved.payout_id),
            arcane_seller_id: String(actor.userId),
            arcane_mode: config.mode,
          },
        },
        {
          idempotencyKey: `payout_${config.mode}_${reserved.payout_id}`,
        },
      );
    } catch (stripeErr) {
      // Phase 2 rollback: restore reserved funds back to seller's mode-isolated wallet!
      try {
        await admin.rpc("payments_fail_seller_payout", {
          p_payout_id: reserved.payout_id,
          p_error: stripeErr?.message || "Stripe transfer failed",
        });
      } catch {
        // Best-effort rollback
      }

      const err = new Error(
        "Stripe payout transfer failed. Your wallet balance has been restored.",
      );
      err.status = 502;
      err.code = "STRIPE_TRANSFER_FAILED";
      throw err;
    }

    // Phase 3: Finalize payout & ledger records.
    const { data: finalized, error: finalizeErr } = await admin.rpc(
      "payments_finalize_seller_payout",
      {
        p_payout_id: reserved.payout_id,
        p_stripe_transfer_id: transfer.id,
        p_status: "paid",
      },
    );

    if (finalizeErr) {
      console.error("Transfer succeeded at Stripe but payout finalize errored:", {
        payoutId: reserved.payout_id,
        transferId: transfer.id,
        message: finalizeErr.message,
      });
    }

    await dispatchPaymentEmail({
      admin,
      userId: actor.userId,
      recipientEmail: actor.email,
      mode: config.mode,
      template: "payout_sent",
      payload: {
        payoutId: reserved.payout_id,
        transferId: transfer.id,
        amountUsd: Number(finalized?.amount_usd ?? reserved.amount_usd),
      },
      env,
    }).catch(() => {});

    return {
      success: true,
      payoutId: reserved.payout_id,
      transferId: transfer.id,
      amountUsd: Number(finalized?.amount_usd ?? reserved.amount_usd),
      status: finalized?.status || "paid",
      mode: config.mode,
    };
  }

  return {
    getConnectStatus,
    startOnboarding,
    createDashboardLink,
    executeStripeWithdrawal,
  };
}
