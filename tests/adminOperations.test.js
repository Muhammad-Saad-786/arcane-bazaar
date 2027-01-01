import { mutateOrder } from "../api/_lib/admin/marketplaceAndOrders.js";
import { mutateWalletsModule } from "../api/_lib/admin/financeAndDisputes.js";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

const actor = { userId: randomUUID(), staffRole: "finance_manager" };
const reason = "Test payment reversal";

test("a rejected wallet credit stops order cancellation and notifications", async () => {
  const writes = [];
  const admin = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle() {
          return { data: { payment_method: "wallet", escrow_status: "held", amount: 10 } };
        },
        update() { writes.push(table); return this; },
        insert() { writes.push(table); },
      };
    },
    rpc() { return { error: { message: "Wallet unavailable" } }; },
  };
  await assert.rejects(mutateOrder({
    admin, actor, env: {},
    body: { action: "refund_order", reason, orderId: randomUUID() },
  }), /wallet/i);
  assert.deepEqual(writes, []);
});

test("live adjustments above threshold always require a second reviewer", async () => {
  const calls = [];
  const admin = {
    rpc(name) {
      calls.push(name);
      return { data: { id: randomUUID(), escrow: { dual_control_threshold_usd: 100 } } };
    },
  };
  const result = await mutateWalletsModule({
    admin, actor,
    body: { action: "credit", mode: "live", amount: 105, userId: randomUUID(), reason, bypassDualControl: true },
  });
  assert.equal(result.queuedForApproval, true);
  assert.equal(calls.includes("admin_wallet_operation"), false);
});
