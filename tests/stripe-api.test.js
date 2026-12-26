import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { deriveStripeMode, getAllowedOrigins, resolveSafeAppUrl } from "../api/_lib/env.js";
import { verifyStripeWebhookEvent, extract3DSStatus } from "../api/_lib/stripe.js";
import { createCheckoutService } from "../api/_lib/checkoutService.js";
import { createDepositService } from "../api/_lib/depositService.js";
import { createRefundService } from "../api/_lib/refundService.js";
import { createConnectService } from "../api/_lib/connectService.js";
import { calculatePlatformCommission } from "../api/_lib/commission.js";
import { scorePaymentRisk, extractStripeRadarRisk } from "../api/_lib/fraud.js";
import { dispatchPaymentEmail, renderPaymentEmail } from "../api/_lib/email.js";
import { readRawBody, resetRateLimits } from "../api/_lib/security.js";

test("deriveStripeMode strictly distinguishes sandbox vs live and rejects mismatches", () => {
  assert.equal(deriveStripeMode("sk_test_12345", "sandbox"), "sandbox");
  assert.equal(deriveStripeMode("sk_live_12345", "live"), "live");
  assert.equal(deriveStripeMode("sk_live_12345", "production"), "live");

  assert.throws(() => deriveStripeMode("", "sandbox"), /not configured/i);
  assert.throws(() => deriveStripeMode("pk_test_wrong", "sandbox"), /Invalid Stripe secret key/i);
  assert.throws(() => deriveStripeMode("sk_live_12345", "sandbox"), /does not match/i);
  assert.throws(() => deriveStripeMode("sk_test_12345", "live"), /does not match/i);
});

test("resolveSafeAppUrl ignores untrusted Origin headers to prevent open redirects", () => {
  const env = {
    NODE_ENV: "production",
    APP_URL: "https://arcanebazaar.store",
    ALLOWED_ORIGINS: "https://arcanebazaar.store",
  };
  const evilReq = { headers: { origin: "https://evil.example.com" } };
  assert.equal(resolveSafeAppUrl(evilReq, env), "https://arcanebazaar.store");

  const validReq = { headers: { origin: "https://arcanebazaar.store" } };
  assert.equal(resolveSafeAppUrl(validReq, env), "https://arcanebazaar.store");
});

test("verifyStripeWebhookEvent verifies HMAC signature and enforces livemode match", () => {
  const realStripe = new Stripe("sk_test_dummy_key_for_signing");
  const secret = "whsec_test_secret_1234567890";
  const payload = JSON.stringify({
    id: "evt_test_1",
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: { object: { id: "cs_test_1" } },
  });
  const sig = realStripe.webhooks.generateTestHeaderString({ payload, secret });

  // Valid sandbox webhook passes
  const event = verifyStripeWebhookEvent(Buffer.from(payload), sig, {
    stripe: realStripe,
    webhookSecret: secret,
    mode: "sandbox",
  });
  assert.equal(event.id, "evt_test_1");

  // Tampered body fails
  assert.throws(
    () =>
      verifyStripeWebhookEvent(Buffer.from(payload + " "), sig, {
        stripe: realStripe,
        webhookSecret: secret,
        mode: "sandbox",
      }),
    /signature verification failed/i,
  );

  // Test event sent to live mode fails
  assert.throws(
    () =>
      verifyStripeWebhookEvent(Buffer.from(payload), sig, {
        stripe: realStripe,
        webhookSecret: secret,
        mode: "live",
      }),
    /livemode does not match/i,
  );
});

test("extract3DSStatus detects authenticated and authentication_required states", () => {
  assert.equal(
    extract3DSStatus({
      latest_charge: {
        payment_method_details: { card: { three_d_secure: { result: "authenticated" } } },
      },
    }),
    "authenticated",
  );
  assert.equal(
    extract3DSStatus({ last_payment_error: { code: "authentication_required" } }),
    "authentication_required",
  );
});

test("createCardCheckout sets 3DS options, idempotencyKey, and prevents duplicate sessions", async () => {
  resetRateLimits();
  const createdSessions = [];
  const rpcCalls = [];
  const checkoutKey = randomUUID();
  const listingId = randomUUID();
  const sessionRecordId = randomUUID();

  const mockStripe = {
    checkout: {
      sessions: {
        create: async (params, opts) => {
          createdSessions.push({ params, opts });
          return {
            id: "cs_test_created_1",
            url: "https://checkout.stripe.com/c/pay/cs_test_created_1",
            payment_intent: "pi_test_1",
            expires_at: Math.floor(Date.now() / 1000) + 1800,
          };
        },
        retrieve: async (id) => ({
          id,
          status: "open",
          url: `https://checkout.stripe.com/c/pay/${id}`,
          payment_status: "unpaid",
        }),
      },
    },
  };

  let preparedOnce = false;
  const mockAdmin = {
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (name === "payments_prepare_card_checkout") {
        if (!preparedOnce) {
          preparedOnce = true;
          return {
            data: {
              state: "new_session",
              session_record_id: sessionRecordId,
              checkout_key: checkoutKey,
              listing_id: listingId,
              listing_title: "Radiant Account",
              seller_id: randomUUID(),
              amount_usd: 25,
              amount_cents: 2500,
              currency: "USD",
            },
            error: null,
          };
        }
        return {
          data: {
            state: "existing_session",
            session_record_id: sessionRecordId,
            stripe_checkout_session_id: "cs_test_created_1",
          },
          error: null,
        };
      }
      if (name === "payments_attach_stripe_session") {
        return { data: true, error: null };
      }
      return { data: null, error: null };
    },
  };

  const service = createCheckoutService({
    env: {
      STRIPE_SECRET_KEY: "sk_test_mock_key",
      STRIPE_MODE: "sandbox",
      STRIPE_3DS_POLICY: "any",
      APP_URL: "http://localhost:5173",
      ALLOWED_ORIGINS: "http://localhost:5173",
    },
    stripeClient: mockStripe,
    supabaseAdmin: mockAdmin,
  });

  const actor = { userId: randomUUID(), email: "buyer@example.com", role: "buyer" };
  const req = { headers: { origin: "http://localhost:5173" }, socket: {} };

  // First checkout creates Stripe Checkout Session with 3DS + idempotency key
  const res1 = await service.createCardCheckout({
    actor,
    req,
    body: { listingId, expectedPrice: 25, checkoutKey },
  });
  assert.equal(res1.sessionId, "cs_test_created_1");
  assert.equal(res1.mode, "sandbox");
  assert.equal(res1.reused, false);
  assert.equal(createdSessions.length, 1);
  assert.deepEqual(createdSessions[0].params.allowed_payment_method_types, ["card"]);
  assert.equal(createdSessions[0].params.payment_method_types, undefined);
  assert.equal(
    createdSessions[0].params.payment_method_options.card.request_three_d_secure,
    "any",
  );
  assert.match(createdSessions[0].opts.idempotencyKey, /^checkout_sandbox_/);

  // Second attempt with same checkoutKey reuses open session instead of creating a second charge
  const res2 = await service.createCardCheckout({
    actor,
    req,
    body: { listingId, expectedPrice: 25, checkoutKey },
  });
  assert.equal(res2.reused, true);
  assert.equal(res2.sessionId, "cs_test_created_1");
  assert.equal(createdSessions.length, 1);
});

test("handleStripeWebhook deduplicates replays and triggers automatic refund on inventory conflict", async () => {
  const signer = new Stripe("sk_test_dummy_key");
  const secret = "whsec_test_webhook_secret_xyz";
  const refundsCreated = [];
  const seenEvents = new Map();

  const mockStripe = {
    webhooks: signer.webhooks,
    paymentIntents: {
      retrieve: async (id) => ({
        id,
        latest_charge: {
          id: "ch_test_99",
          payment_method_details: { card: { three_d_secure: { result: "authenticated" } } },
        },
      }),
    },
    refunds: {
      create: async (params, opts) => {
        refundsCreated.push({ params, opts });
        return { id: "re_test_auto_1", status: "succeeded" };
      },
    },
  };

  const mockAdmin = {
    rpc: async (name, args) => {
      if (name === "payments_record_webhook_event") {
        if (seenEvents.has(args.p_event_id)) {
          return { data: { duplicate: true, status: seenEvents.get(args.p_event_id) }, error: null };
        }
        seenEvents.set(args.p_event_id, "processing");
        return { data: { duplicate: false, status: "processing" }, error: null };
      }
      if (name === "payments_complete_webhook_event") {
        seenEvents.set(args.p_event_id, args.p_status);
        return { data: true, error: null };
      }
      if (name === "payments_finalize_card_order") {
        return {
          data: {
            status: "refund_required",
            reason: "inventory_unavailable",
            payment_intent_id: args.p_payment_intent_id,
          },
          error: null,
        };
      }
      if (name === "payments_mark_session_status") {
        return { data: true, error: null };
      }
      return { data: null, error: null };
    },
  };

  const service = createCheckoutService({
    env: {
      STRIPE_SECRET_KEY: "sk_test_mock_key",
      STRIPE_WEBHOOK_SECRET: secret,
      STRIPE_MODE: "sandbox",
    },
    stripeClient: mockStripe,
    supabaseAdmin: mockAdmin,
  });

  const payload = JSON.stringify({
    id: "evt_race_1",
    object: "event",
    type: "checkout.session.completed",
    livemode: false,
    data: {
      object: {
        id: "cs_test_race_1",
        payment_status: "paid",
        payment_intent: "pi_test_race_1",
        amount_total: 4999,
        currency: "usd",
        metadata: { arcane_kind: "order" },
      },
    },
  });
  const sig = signer.webhooks.generateTestHeaderString({ payload, secret });

  // First webhook delivery triggers automatic Stripe refund
  const first = await service.handleStripeWebhook({
    rawBody: Buffer.from(payload),
    signature: sig,
  });
  assert.equal(first.duplicate, false);
  assert.equal(first.result.status, "refunded");
  assert.equal(refundsCreated.length, 1);
  assert.equal(refundsCreated[0].params.payment_intent, "pi_test_race_1");

  // Replayed webhook delivery is deduplicated with zero duplicate refund calls
  const replay = await service.handleStripeWebhook({
    rawBody: Buffer.from(payload),
    signature: sig,
  });
  assert.equal(replay.duplicate, true);
  assert.equal(refundsCreated.length, 1);
});

test("createWalletDeposit enforces min/max limits and rejects sandbox wallet orders in live mode", async () => {
  resetRateLimits();
  const createdSessions = [];
  const mockStripe = {
    checkout: {
      sessions: {
        create: async (params, opts) => {
          createdSessions.push({ params, opts });
          return {
            id: "cs_test_dep_99",
            url: "https://checkout.stripe.com/c/pay/cs_test_dep_99",
            payment_intent: "pi_test_dep_99",
            expires_at: Math.floor(Date.now() / 1000) + 1800,
          };
        },
      },
    },
  };
  const mockAdmin = {
    rpc: async (name) => {
      if (name === "payments_prepare_wallet_deposit") {
        return {
          data: {
            state: "new_session",
            session_record_id: randomUUID(),
            checkout_key: randomUUID(),
            amount_usd: 50,
            amount_cents: 5000,
            currency: "USD",
          },
          error: null,
        };
      }
      return { data: true, error: null };
    },
  };

  const depositService = createDepositService({
    env: {
      STRIPE_SECRET_KEY: "sk_test_mock_key",
      STRIPE_MODE: "sandbox",
      MIN_DEPOSIT_USD: "10",
      MAX_DEPOSIT_USD: "500",
      APP_URL: "http://localhost:5173",
      ALLOWED_ORIGINS: "http://localhost:5173",
    },
    stripeClient: mockStripe,
    supabaseAdmin: mockAdmin,
  });

  const actor = { userId: randomUUID(), email: "buyer@example.com", role: "buyer" };
  const req = { headers: { origin: "http://localhost:5173" }, socket: {} };

  await assert.rejects(
    () =>
      depositService.createWalletDeposit({
        actor,
        req,
        body: { amountUsd: 5, checkoutKey: randomUUID() },
      }),
    /Minimum wallet deposit is \$10\.00/,
  );

  await assert.rejects(
    () =>
      depositService.createWalletDeposit({
        actor,
        req,
        body: { amountUsd: 600, checkoutKey: randomUUID() },
      }),
    /Maximum wallet deposit is \$500\.00/,
  );

  const ok = await depositService.createWalletDeposit({
    actor,
    req,
    body: { amountUsd: 50, checkoutKey: randomUUID() },
  });
  assert.equal(ok.sessionId, "cs_test_dep_99");
  assert.equal(createdSessions[0].params.metadata.arcane_kind, "deposit");

  // Live mode strictly refuses sandbox_wallet_order!
  const liveCheckoutService = createCheckoutService({
    env: {
      STRIPE_SECRET_KEY: "sk_live_mock_key",
      STRIPE_MODE: "live",
      APP_URL: "https://arcanebazaar.store",
    },
    stripeClient: mockStripe,
    supabaseAdmin: mockAdmin,
  });
  await assert.rejects(
    () =>
      liveCheckoutService.placeSandboxWalletOrder({
        actor,
        req,
        body: { listingId: randomUUID(), expectedPrice: 10, checkoutKey: randomUUID() },
      }),
    /disabled in production/i,
  );
});

test("calculatePlatformCommission applies exact tiered seller fees (8%, 7%, 6%, 5%)", () => {
  assert.deepEqual(
    { rate: calculatePlatformCommission(100, 0).rate, net: calculatePlatformCommission(100, 0).netUsd },
    { rate: 0.08, net: 92 },
  );
  assert.deepEqual(
    { rate: calculatePlatformCommission(100, 10).rate, net: calculatePlatformCommission(100, 10).netUsd },
    { rate: 0.07, net: 93 },
  );
  assert.deepEqual(
    { rate: calculatePlatformCommission(100, 50).rate, net: calculatePlatformCommission(100, 50).netUsd },
    { rate: 0.06, net: 94 },
  );
  assert.deepEqual(
    { rate: calculatePlatformCommission(100, 200).rate, net: calculatePlatformCommission(100, 200).netUsd },
    { rate: 0.05, net: 95 },
  );
});

test("processCardRefund enforces AAL2 for admin/dispute refunds, uses idempotencyKey, and rolls back on Stripe error", async () => {
  resetRateLimits();
  const orderId = randomUUID();
  let failedRolledBack = false;
  let finalized = false;

  const mockAdmin = {
    rpc: async (name) => {
      if (name === "payments_reserve_card_refund") {
        return {
          data: {
            state: "reserved",
            order_id: orderId,
            payment_intent_id: "pi_test_ref_1",
            amount_cents: 4500,
            amount_usd: 45,
            payment_mode: "sandbox",
          },
          error: null,
        };
      }
      if (name === "payments_fail_card_refund") {
        failedRolledBack = true;
        return { data: true, error: null };
      }
      if (name === "payments_finalize_card_refund") {
        finalized = true;
        return { data: { status: "refunded", amount_usd: 45 }, error: null };
      }
      return { data: null, error: null };
    },
  };

  let shouldFailStripe = true;
  const refundCalls = [];
  const mockStripe = {
    refunds: {
      create: async (params, opts) => {
        refundCalls.push({ params, opts });
        if (shouldFailStripe) throw new Error("Stripe network timeout");
        return { id: "re_test_ok_1", status: "succeeded" };
      },
    },
  };

  const refundService = createRefundService({
    env: { STRIPE_SECRET_KEY: "sk_test_mock_key", STRIPE_MODE: "sandbox" },
    stripeClient: mockStripe,
    supabaseAdmin: mockAdmin,
  });

  // Non-AAL2 admin rejected for dispute_refund!
  await assert.rejects(
    () =>
      refundService.processCardRefund({
        actor: { userId: randomUUID(), role: "admin", aal: "aal1", mfaEnrolled: true },
        body: { orderId, kind: "dispute_refund", reason: "Refund approved after review" },
      }),
    /two-factor access is required/i,
  );

  // Stripe failure rolls back reservation cleanly
  await assert.rejects(
    () =>
      refundService.processCardRefund({
        actor: { userId: randomUUID(), role: "buyer", aal: "aal1", mfaEnrolled: false },
        body: { orderId, kind: "cancel", reason: "Changed mind" },
      }),
    /could not complete the card refund/i,
  );
  assert.equal(failedRolledBack, true);
  assert.equal(finalized, false);

  // Retry succeeds with deterministic idempotency key!
  shouldFailStripe = false;
  const res = await refundService.processCardRefund({
    actor: { userId: randomUUID(), role: "admin", aal: "aal2", mfaEnrolled: true },
    body: { orderId, kind: "dispute_refund", reason: "Refund approved after review", seenStatements: 0 },
  });
  assert.equal(res.success, true);
  assert.equal(res.refundId, "re_test_ok_1");
  assert.equal(finalized, true);
  assert.equal(refundCalls[1].opts.idempotencyKey, `refund_sandbox_${orderId}`);
});

test("executeStripeWithdrawal transfers via Stripe Connect with idempotencyKey and rolls back on failure", async () => {
  resetRateLimits();
  const payoutId = randomUUID();
  let rolledBack = false;
  let finalizedTransferId = null;

  const mockAdmin = {
    rpc: async (name, args) => {
      if (name === "payments_reserve_seller_payout") {
        return {
          data: {
            payout_id: payoutId,
            stripe_account_id: "acct_test_123",
            amount_cents: 5000,
            amount_usd: 50,
            payment_mode: "sandbox",
          },
          error: null,
        };
      }
      if (name === "payments_fail_seller_payout") {
        rolledBack = true;
        return { data: true, error: null };
      }
      if (name === "payments_finalize_seller_payout") {
        finalizedTransferId = args.p_stripe_transfer_id;
        return { data: { payout_id: payoutId, status: "paid", amount_usd: 50 }, error: null };
      }
      return { data: null, error: null };
    },
  };

  let failTransfer = true;
  const transferCalls = [];
  const mockStripe = {
    transfers: {
      create: async (params, opts) => {
        transferCalls.push({ params, opts });
        if (failTransfer) throw new Error("Stripe transfer error");
        return { id: "tr_test_ok_99" };
      },
    },
  };

  const connectService = createConnectService({
    env: { STRIPE_SECRET_KEY: "sk_test_mock_key", STRIPE_MODE: "sandbox" },
    stripeClient: mockStripe,
    supabaseAdmin: mockAdmin,
  });

  const sellerActor = { userId: randomUUID(), role: "seller", email: "seller@example.com" };

  // Below $10 minimum rejected
  await assert.rejects(
    () =>
      connectService.executeStripeWithdrawal({
        actor: sellerActor,
        body: { action: "withdraw", amountUsd: 5 },
      }),
    /Minimum withdrawal is \$10\.00/,
  );

  // Stripe failure rolls back reserved balance cleanly
  await assert.rejects(
    () =>
      connectService.executeStripeWithdrawal({
        actor: sellerActor,
        body: { action: "withdraw", amountUsd: 50 },
      }),
    /wallet balance has been restored/i,
  );
  assert.equal(rolledBack, true);

  // Successful transfer finalizes cleanly with idempotencyKey
  failTransfer = false;
  const res = await connectService.executeStripeWithdrawal({
    actor: sellerActor,
    body: { action: "withdraw", amountUsd: 50 },
  });
  assert.equal(res.success, true);
  assert.equal(res.transferId, "tr_test_ok_99");
  assert.equal(finalizedTransferId, "tr_test_ok_99");
  assert.equal(transferCalls[1].opts.idempotencyKey, `payout_sandbox_${payoutId}`);
});

test("scorePaymentRisk and extractStripeRadarRisk detect fraud velocity, chargebacks & Radar holds", () => {
  const clean = scorePaymentRisk({
    amountUsd: 25,
    signals: { account_age_hours: 120, completed_orders: 5 },
  });
  assert.equal(clean.level, "low");
  assert.equal(clean.blocked, false);
  assert.equal(clean.force3DS, false);

  const highRisk = scorePaymentRisk({
    amountUsd: 550,
    signals: { account_age_hours: 2, completed_orders: 0, failed_24h: 3 },
  });
  assert.equal(highRisk.level, "high");
  assert.equal(highRisk.force3DS, true);
  assert.equal(highRisk.blocked, false);

  const blocked = scorePaymentRisk({
    amountUsd: 100,
    signals: { prior_chargebacks: 2, failed_24h: 5 },
  });
  assert.equal(blocked.level, "blocked");
  assert.equal(blocked.blocked, true);

  const radarHighest = extractStripeRadarRisk({
    latest_charge: { outcome: { risk_level: "highest", risk_score: 92, reason: "rule" } },
  });
  assert.equal(radarHighest.action, "escrow_hold");
  assert.equal(radarHighest.score, 92);
});

test("dispatchPaymentEmail queues to DB when RESEND_API_KEY is unset and sends via Resend when configured", async () => {
  const logged = [];
  const mockAdmin = {
    rpc: async (name, args) => {
      if (name === "payments_log_email") logged.push(args);
      return { data: randomUUID(), error: null };
    },
  };

  // Without RESEND_API_KEY -> safely logs as queued
  const queuedRes = await dispatchPaymentEmail({
    admin: mockAdmin,
    userId: randomUUID(),
    recipientEmail: "buyer@example.com",
    mode: "sandbox",
    template: "payment_verified",
    payload: { orderId: "12345678-aaaa-bbbb-cccc-1234567890ab", amountUsd: 49.99 },
    env: {},
  });
  assert.equal(queuedRes.status, "queued");
  assert.match(queuedRes.subject, /^\[SANDBOX\]/);
  assert.equal(logged.length, 1);

  // With RESEND_API_KEY -> dispatches via Resend API & marks sent
  const sentRes = await dispatchPaymentEmail({
    admin: mockAdmin,
    userId: randomUUID(),
    recipientEmail: "buyer@example.com",
    mode: "live",
    template: "order_refunded",
    payload: { orderId: "12345678-aaaa-bbbb-cccc-1234567890ab", amountUsd: 49.99, reason: "Cancelled" },
    env: { RESEND_API_KEY: "re_test_key" },
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: "email_123" }),
    }),
  });
  assert.equal(sentRes.status, "sent");
  assert.equal(sentRes.providerId, "email_123");

  // HTML escaping check prevents XSS in email bodies
  const rendered = renderPaymentEmail(
    "order_refunded",
    { orderId: "12345678", amountUsd: 10, reason: "<script>alert(1)</script>" },
    "live",
  );
  assert.doesNotMatch(rendered.html, /<script>/);
});

test("readRawBody reads raw stream before touching Vercel lazy req.body getter and allows www sibling origin", async () => {
  let bodyGetterCalled = false;
  const fakeVercelReq = {
    readableEnded: false,
    async *[Symbol.asyncIterator]() {
      yield Buffer.from('{"id":"evt_vercel_1"}', "utf8");
    },
  };
  Object.defineProperty(fakeVercelReq, "body", {
    get() {
      bodyGetterCalled = true;
      return { id: "evt_vercel_1" };
    },
  });

  const raw = await readRawBody(fakeVercelReq);
  assert.equal(bodyGetterCalled, false);
  assert.equal(raw.toString("utf8"), '{"id":"evt_vercel_1"}');

  const origins = getAllowedOrigins({
    NODE_ENV: "production",
    APP_URL: "https://zazastore.games",
  });
  assert.equal(origins.has("https://zazastore.games"), true);
  assert.equal(origins.has("https://www.zazastore.games"), true);
  assert.equal(origins.has("https://evil.example.com"), false);
});
