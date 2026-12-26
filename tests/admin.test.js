import test from "node:test";
import assert from "node:assert/strict";
import {
  STAFF_ROLES,
  hasStaffPermission,
  listAllowedModules,
  writeAuditLog,
} from "../api/_lib/admin/rbac.js";
import {
  assertUuid,
  mapDatabaseError,
  safeUrlOrPath,
  sanitizePostgrestTerm,
} from "../api/_lib/sanitize.js";
import {
  dispatchPaymentEmail,
  getEmailChannel,
  getZohoMailboxConfig,
} from "../api/_lib/email.js";

test("all 10 enterprise staff roles are defined with least-privilege permissions", () => {
  const expectedRoles = [
    "super_admin",
    "operations_manager",
    "finance_manager",
    "trust_safety_officer",
    "dispute_manager",
    "support_agent",
    "kyc_reviewer",
    "content_manager",
    "marketing_manager",
    "analyst",
  ];
  assert.deepEqual(Object.keys(STAFF_ROLES).sort(), expectedRoles.sort());

  // Super Admin has full R/W/Fin everywhere
  assert.equal(hasStaffPermission("super_admin", "staff", "financial"), true);
  assert.equal(hasStaffPermission("super_admin", "system", "write"), true);

  // Analyst is strictly read-only and cannot access staff RBAC
  assert.equal(hasStaffPermission("analyst", "overview", "read"), true);
  assert.equal(hasStaffPermission("analyst", "revenue", "read"), true);
  assert.equal(hasStaffPermission("analyst", "revenue", "write"), false);
  assert.equal(hasStaffPermission("analyst", "wallets", "financial"), false);
  assert.equal(hasStaffPermission("analyst", "staff", "read"), false);

  // Finance Manager can execute financial actions on payments/wallets/payouts, but cannot edit CMS or delete listings
  assert.equal(hasStaffPermission("finance_manager", "wallets", "financial"), true);
  assert.equal(hasStaffPermission("finance_manager", "payouts", "financial"), true);
  assert.equal(hasStaffPermission("finance_manager", "content", "write"), false);
  assert.equal(hasStaffPermission("finance_manager", "listings", "write"), false);

  // Support Agent can reply to tickets & read orders, but cannot refund or freeze wallets
  assert.equal(hasStaffPermission("support_agent", "support", "write"), true);
  assert.equal(hasStaffPermission("support_agent", "orders", "read"), true);
  assert.equal(hasStaffPermission("support_agent", "orders", "financial"), false);
  assert.equal(hasStaffPermission("support_agent", "wallets", "financial"), false);

  // KYC Reviewer only has write access on sellers
  assert.equal(hasStaffPermission("kyc_reviewer", "sellers", "write"), true);
  assert.equal(hasStaffPermission("kyc_reviewer", "payments", "read"), false);

  // Permission overrides take precedence cleanly
  assert.equal(
    hasStaffPermission("analyst", "marketing", "write", { marketing: ["read", "write"] }),
    true,
  );
  assert.equal(
    hasStaffPermission("super_admin", "system", "write", { system: ["read"] }),
    false,
  );
});

test("listAllowedModules returns complete 21-module permission map", () => {
  const mods = listAllowedModules("dispute_manager");
  assert.equal(mods.disputes.read, true);
  assert.equal(mods.disputes.write, true);
  assert.equal(mods.disputes.financial, true);
  assert.equal(mods.marketing.read, false);
  assert.equal(mods.staff.read, false);
  assert.equal(Object.keys(mods).length, 21);
});

test("writeAuditLog works with Supabase PostgrestFilterBuilder thenables (no .catch method)", async () => {
  let calledName = null;
  let calledArgs = null;
  const thenableOnlyAdmin = {
    rpc(name, args) {
      calledName = name;
      calledArgs = args;
      // Intentionally omit .catch() to mirror @supabase/supabase-js PostgrestFilterBuilder
      return {
        then(resolve) {
          return Promise.resolve({ data: "audit-1", error: null }).then(resolve);
        },
      };
    },
  };
  await writeAuditLog(
    thenableOnlyAdmin,
    { userId: "u-1", staffRole: "super_admin", ipHash: "h1" },
    { module: "notifications", action: "send_broadcast", targetType: "notification", targetId: "all" },
  );
  assert.equal(calledName, "admin_write_audit_log");
  assert.equal(calledArgs.p_module, "notifications");
  assert.equal(calledArgs.p_action, "send_broadcast");
});

test("sanitizePostgrestTerm, assertUuid, safeUrlOrPath and mapDatabaseError prevent injection", () => {
  const injected = sanitizePostgrestTerm("admin,role.eq.admin); DROP TABLE profiles;-- %_*");
  assert.equal(injected.includes(","), false);
  assert.equal(injected.includes(";"), false);
  assert.equal(injected.includes("("), false);
  assert.equal(injected.includes(")"), false);
  assert.equal(injected.includes("%"), false);

  assert.throws(() => assertUuid("not-a-uuid", "userId"), /Invalid userId format/);
  assert.equal(
    assertUuid("cf8d399c-0561-428a-bb79-12ca0c79e813", "userId"),
    "cf8d399c-0561-428a-bb79-12ca0c79e813",
  );

  assert.equal(safeUrlOrPath("javascript:alert(1)", "/safe"), "/safe");
  assert.equal(safeUrlOrPath("//evil.com/phish", "/safe"), "/safe");
  assert.equal(safeUrlOrPath("/dashboard/orders", "/safe"), "/dashboard/orders");
  assert.equal(safeUrlOrPath("https://zazastore.games/logo.png", ""), "https://zazastore.games/logo.png");

  assert.equal(mapDatabaseError({ code: "23505" }).status, 409);
  assert.equal(mapDatabaseError({ code: "22P02" }).status, 400);
  assert.equal(mapDatabaseError({ code: "23514" }).status, 400);
});

test("Zoho Mail dual-mailbox routing sends support@zaza.games and payments@zazastore.games cleanly", async () => {
  assert.equal(getEmailChannel("support_reply"), "support");
  assert.equal(getEmailChannel("kyc_approved"), "support");
  assert.equal(getEmailChannel("order_placed"), "payments");
  assert.equal(getEmailChannel("deposit_credited"), "payments");

  const env = {
    ZOHO_SMTP_HOST: "smtp.zoho.com",
    ZOHO_SMTP_PORT: "465",
    ZOHO_PAYMENTS_USER: "payments@zazastore.games",
    ZOHO_PAYMENTS_PASS: "app-pass-pay",
    ZOHO_SUPPORT_USER: "support@zaza.games",
    ZOHO_SUPPORT_PASS: "app-pass-sup",
  };
  const payCfg = getZohoMailboxConfig("payments", env);
  const supCfg = getZohoMailboxConfig("support", env);
  assert.equal(payCfg.configured, true);
  assert.equal(payCfg.user, "payments@zazastore.games");
  assert.equal(supCfg.configured, true);
  assert.equal(supCfg.user, "support@zaza.games");

  const sentMails = [];
  const mockTransport = () => ({
    async sendMail(msg) {
      sentMails.push(msg);
      return { messageId: "<zoho-test-1@zazastore.games>" };
    },
  });

  const r1 = await dispatchPaymentEmail({
    admin: null,
    recipientEmail: "buyer@example.com",
    mode: "live",
    template: "order_placed",
    payload: { orderId: "12345678-aaaa-bbbb-cccc-1234567890ab", amountUsd: 49.99, listingTitle: "Mythic Account" },
    env,
    transportFactory: mockTransport,
  });
  assert.equal(r1.status, "sent");
  assert.equal(r1.channel, "payments");
  assert.match(sentMails[0].from, /payments@zazastore\.games/);

  const r2 = await dispatchPaymentEmail({
    admin: null,
    recipientEmail: "buyer@example.com",
    mode: "live",
    template: "support_reply",
    payload: { ticketRef: "TKT-100", reply: "We have resolved your issue." },
    env,
    transportFactory: mockTransport,
  });
  assert.equal(r2.status, "sent");
  assert.equal(r2.channel, "support");
  assert.match(sentMails[1].from, /support@zaza\.games/);
});
