import { writeAuditLog } from "./rbac.js";
import { createAdminPaymentsService } from "../adminPaymentsService.js";
import { createRefundService } from "../refundService.js";
import { assertUuid, mapDatabaseError } from "../sanitize.js";
import { dispatchPaymentEmail } from "../email.js";

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export async function getPaymentsModule({ admin, env, mode = null }) {
  const svc = createAdminPaymentsService({ env, supabaseAdmin: admin });
  const [overview, tx, cb, recon, webhooks] = await Promise.all([
    svc.getDashboardData({ view: "overview", mode }),
    svc.getDashboardData({ view: "transactions", mode, limit: 60 }),
    svc.getDashboardData({ view: "chargebacks", mode, limit: 50 }),
    svc.getDashboardData({ view: "reconciliation", mode }),
    admin.rpc("admin_query_private", { p_table: "webhook_events", p_limit: 50, p_offset: 0 }),
  ]);

  const sessions = tx.data?.sessions || [];
  const succeededCardUsd = sessions
    .filter((s) => s.status === "succeeded")
    .reduce((sum, s) => sum + num(s.amount_usd), 0);
  const estProcessingFees =
    sessions.filter((s) => s.status === "succeeded").length * 0.3 + succeededCardUsd * 0.029;

  // Duplicate detection: same user + amount within 2 minutes
  const duplicates = [];
  for (let i = 0; i < sessions.length; i += 1) {
    for (let j = i + 1; j < Math.min(i + 10, sessions.length); j += 1) {
      const a = sessions[i];
      const b = sessions[j];
      if (
        a.user_id === b.user_id &&
        num(a.amount_usd) === num(b.amount_usd) &&
        Math.abs(new Date(a.created_at) - new Date(b.created_at)) < 120_000
      ) {
        duplicates.push({ first: a.id, second: b.id, user_id: a.user_id, amount_usd: a.amount_usd });
      }
    }
  }

  return {
    activeMode: overview.activeMode,
    cardEnabled: overview.cardEnabled,
    overview: overview.data,
    sessions,
    refunds: tx.data?.refunds || [],
    payouts: tx.data?.payouts || [],
    chargebacks: cb.data?.chargebacks || [],
    reconciliation: recon.data,
    webhooks: webhooks.data || [],
    processingFeesUsd: Math.round(estProcessingFees * 100) / 100,
    duplicateCandidates: duplicates,
  };
}

export async function mutatePaymentsModule({ admin, actor, body, env }) {
  const svc = createAdminPaymentsService({ env, supabaseAdmin: admin });
  const result = await svc.handleAdminAction({ actor, body });
  await writeAuditLog(admin, actor, {
    module: "payments", action: body.action, targetType: "payment",
    targetId: body.orderId || body.sessionId || body.disputeId || body.alertId || null,
    isFinancial: ["issue_admin_refund", "reconcile_session"].includes(body.action),
    after: result, reason: body.reason || body.note || body.evidenceText || body.action,
  });
  return result;
}

export async function getWalletsModule({ admin }) {
  const [{ data: wallets }, { data: profiles }, { data: orders }, { data: ledger }, { data: approvals }, { data: settings }] =
    await Promise.all([
      admin.from("wallets").select("*").order("balance", { ascending: false }).limit(500),
      admin.from("profiles").select("id,username,email,role,banned"),
      admin.from("orders").select("id,buyer_id,seller_id,amount,escrow_status,payment_mode,status,created_at").eq("escrow_status", "held"),
      admin.from("wallet_transactions").select("*").order("created_at", { ascending: false }).limit(120),
      admin.rpc("admin_query_private", { p_table: "approval_requests", p_limit: 50, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 50, p_offset: 0 }),
    ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  const rows = (wallets || []).map((w) => ({
    ...w,
    username: profById.get(w.user_id)?.username || w.user_id?.slice(0, 8),
    email: profById.get(w.user_id)?.email || "",
    role: profById.get(w.user_id)?.role || "buyer",
    banned: Boolean(profById.get(w.user_id)?.banned),
    negative_flag: num(w.balance) < 0 || num(w.sandbox_balance) < 0,
  }));

  return {
    wallets: rows,
    heldEscrowOrders: orders || [],
    ledger: ledger || [],
    pendingApprovals: (approvals || []).filter((a) => a.status === "pending"),
    escrowSettings: settings?.escrow || {},
    negativeBalances: rows.filter((r) => r.negative_flag),
  };
}

export async function mutateWalletsModule({ admin, actor, body }) {
  const { action } = body;

  if (action === "update_escrow_settings") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "escrow", value: body.settings, updated_by: actor.userId },
    });
    if (error) throw new Error(error.message);
    await writeAuditLog(admin, actor, { module: "wallets", action: "update_escrow_settings", targetType: "setting", targetId: "escrow", after: data });
    return { success: true };
  }

  if (["freeze", "unfreeze", "credit", "debit"].includes(action)) {
    const targetUserId = assertUuid(body.userId, "userId");
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw Object.assign(new Error("Enter a valid positive USD amount."), { status: 400 });
    }
    const mode = body.mode === "sandbox" ? "sandbox" : "live";
    const reason = String(body.reason || "").trim();
    if (reason.length < 10) throw Object.assign(new Error("Audit reason required (10+ characters)"), { status: 400 });

    const { data: settings, error: settingsError } = await admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 });
    if (settingsError) throw mapDatabaseError(settingsError, "Could not verify approval rules.");
    const threshold = Number(settings?.escrow?.dual_control_threshold_usd ?? 250);

    // Approval requirements are determined on the server.
    if (mode === "live" && ["credit", "debit"].includes(action) && amount >= threshold) {
      const { data: reqRow, error } = await admin.rpc("admin_mutate_private", {
        p_op: "create_approval_request",
        p_payload: {
          action_type: "wallet_adjustment",
          target_user_id: targetUserId,
          payment_mode: mode,
          amount_usd: amount,
          payload: { op: action, userId: targetUserId, amount, mode },
          reason,
          requested_by: actor.userId,
        },
      });
      if (error) throw mapDatabaseError(error, "Could not create approval request.");
      await writeAuditLog(admin, actor, {
        module: "wallets", action: "request_wallet_adjustment_approval", targetType: "approval",
        targetId: reqRow.id, isFinancial: true, after: reqRow, reason,
      });
      return { success: true, queuedForApproval: true, approval: reqRow };
    }

    const { data, error } = await admin.rpc("admin_wallet_operation", {
      p_user_id: targetUserId,
      p_op: action,
      p_amount: amount,
      p_mode: mode,
      p_actor_id: actor.userId,
      p_actor_role: actor.staffRole,
      p_reason: reason,
    });
    if (error) throw Object.assign(new Error(error.message), { status: 400 });
    return { success: true, result: data };
  }

  throw Object.assign(new Error("Unknown wallet action"), { status: 400 });
}

export async function getPayoutsModule({ admin }) {
  const [{ data: connectPayouts }, { data: manualTx }, { data: connectAccts }, { data: profiles }, { data: settings }] =
    await Promise.all([
      admin.from("seller_payouts").select("*").order("requested_at", { ascending: false }).limit(300),
      admin.from("transactions").select("*").eq("type", "withdrawal").order("created_at", { ascending: false }).limit(300),
      admin.from("seller_payout_accounts").select("*").limit(300),
      admin.from("profiles").select("id,username,email,verified_seller"),
      admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
    ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  return {
    connectPayouts: (connectPayouts || []).map((p) => ({
      ...p,
      seller_username: profById.get(p.seller_id)?.username || p.seller_id?.slice(0, 8),
    })),
    manualWithdrawals: (manualTx || []).map((t) => ({
      ...t,
      seller_username: profById.get(t.seller_id)?.username || t.seller_id?.slice(0, 8),
    })),
    connectAccounts: (connectAccts || []).map((a) => ({
      ...a,
      seller_username: profById.get(a.seller_id)?.username || a.seller_id?.slice(0, 8),
    })),
    withdrawalSettings: settings?.withdrawals || {},
  };
}

export async function mutatePayoutsModule({ admin, actor, body }) {
  const { action, transactionId, reason } = body;

  if (action === "approve_manual" || action === "reject_manual") {
    if (!transactionId) throw Object.assign(new Error("Missing transactionId"), { status: 400 });
    if (!reason || reason.trim().length < 5) throw Object.assign(new Error("Provide a decision note"), { status: 400 });
    const { data: tx } = await admin.from("transactions").select("*").eq("id", transactionId).maybeSingle();
    if (!tx || tx.status !== "pending") throw Object.assign(new Error("Withdrawal is not pending"), { status: 409 });

    const amount = Math.abs(num(tx.amount));
    if (action === "approve_manual") {
      // Debit wallet atomically when settling manual withdrawal!
      const { error: wErr } = await admin.rpc("admin_wallet_operation", {
        p_user_id: tx.seller_id,
        p_op: "debit",
        p_amount: amount,
        p_mode: tx.payment_mode || "live",
        p_actor_id: actor.userId,
        p_actor_role: actor.staffRole,
        p_reason: `Manual withdrawal approved #${transactionId.slice(0, 8)}: ${reason.trim()}`,
      });
      if (wErr) throw Object.assign(new Error(wErr.message), { status: 409 });
    }

    const nextStatus = action === "approve_manual" ? "completed" : "rejected";
    await admin.from("transactions").update({ status: nextStatus }).eq("id", transactionId);
    await admin.from("notifications").insert({
      user_id: tx.seller_id,
      title: action === "approve_manual" ? "Withdrawal approved" : "Withdrawal rejected",
      message: `$${amount.toFixed(2)} USD — ${reason.trim().slice(0, 300)}`,
      type: "order",
      link: "/seller-dashboard/revenue",
      read: false,
    });
    if (action === "approve_manual") {
      await dispatchPaymentEmail({
        admin,
        userId: tx.seller_id,
        mode: tx.payment_mode || "live",
        template: "payout_sent",
        payload: { amountUsd: amount, transferId: transactionId },
      }).catch(() => {});
    }
    await writeAuditLog(admin, actor, {
      module: "payouts", action, targetType: "withdrawal", targetId: transactionId,
      isFinancial: true, before: { status: tx.status }, after: { status: nextStatus }, reason: reason.trim(),
    });
    return { success: true, status: nextStatus };
  }

  if (action === "update_withdrawal_settings") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "withdrawals", value: body.settings, updated_by: actor.userId },
    });
    if (error) throw new Error(error.message);
    await writeAuditLog(admin, actor, { module: "payouts", action: "update_withdrawal_settings", targetType: "setting", targetId: "withdrawals", after: data });
    return { success: true };
  }

  throw Object.assign(new Error("Unknown payout action"), { status: 400 });
}

export async function getDisputesModule({ admin }) {
  const [{ data: disputes }, { data: orders }, { data: profiles }, { data: statements }, { data: assignments }, { data: settings }, { data: restrictions }] =
    await Promise.all([
      admin.from("disputes").select("*").order("created_at", { ascending: false }).limit(300),
      admin.from("orders").select("id,amount,status,escrow_status,payment_method,payment_mode,proof_path,delivery_note,stripe_dispute_status,created_at"),
      admin.from("profiles").select("id,username,role"),
      admin.rpc("admin_query_private", { p_table: "safety_statements", p_limit: 500, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "case_assignments", p_limit: 500, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "safety_restrictions", p_limit: 100, p_offset: 0 }),
    ]);

  const orderById = new Map((orders || []).map((o) => [o.id, o]));
  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  const assignById = new Map((assignments || []).filter((a) => a.case_type === "dispute").map((a) => [a.case_id, a]));
  const stmtByOrder = new Map();
  for (const s of statements || []) {
    const arr = stmtByOrder.get(s.order_id) || [];
    arr.push(s);
    stmtByOrder.set(s.order_id, arr);
  }

  const rows = (disputes || []).map((d) => {
    const order = orderById.get(d.order_id);
    const assign = assignById.get(d.id) || {};
    const resolutionHours = d.safety_closed_at
      ? Math.round(((new Date(d.safety_closed_at) - new Date(d.created_at)) / 3600_000) * 10) / 10
      : null;
    return {
      ...d,
      order,
      buyer_username: profById.get(d.buyer_id)?.username || d.buyer_id?.slice(0, 8),
      seller_username: profById.get(d.seller_id)?.username || d.seller_id?.slice(0, 8),
      reviewer_username: d.safety_reviewer ? profById.get(d.safety_reviewer)?.username : null,
      statements: stmtByOrder.get(d.order_id) || [],
      assignment: assign,
      resolution_hours: resolutionHours,
    };
  });

  const resolvedTimes = rows.map((r) => r.resolution_hours).filter((x) => x !== null);
  const avgResolutionHours = resolvedTimes.length
    ? Math.round((resolvedTimes.reduce((a, b) => a + b, 0) / resolvedTimes.length) * 10) / 10
    : 0;

  return {
    disputes: rows,
    appeals: (restrictions || []).filter((r) => r.submitted && !r.decided),
    templates: settings?.canned_responses?.dispute || [],
    analytics: {
      open: rows.filter((r) => r.status === "open").length,
      resolved: rows.filter((r) => r.status === "resolved").length,
      avgResolutionHours,
    },
    staffMembers: (profiles || []).filter((p) => p.role === "admin"),
  };
}

export async function mutateDisputesModule({ admin, actor, body, env }) {
  const { action, disputeId, orderId, note } = body;

  if (action === "assign") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_case_assignment",
      p_payload: {
        case_type: "dispute",
        case_id: disputeId,
        assigned_to: body.assignedTo ?? "",
        priority: body.priority || "normal",
        escalated: Boolean(body.escalated),
        evidence_requested: Boolean(body.evidenceRequested),
      },
    });
    if (error) throw new Error(error.message);
    if (body.evidenceRequested && orderId) {
      const { data: order } = await admin.from("orders").select("buyer_id,seller_id").eq("id", orderId).maybeSingle();
      if (order) {
        await admin.from("notifications").insert([
          { user_id: order.buyer_id, title: "Additional dispute evidence requested", message: `Please add a statement for Order #${orderId.slice(0, 8)}.`, type: "order", link: "/dashboard/orders", read: false },
          { user_id: order.seller_id, title: "Additional dispute evidence requested", message: `Please provide evidence for Order #${orderId.slice(0, 8)}.`, type: "order", link: "/seller-dashboard/orders", read: false },
        ]);
      }
    }
    await writeAuditLog(admin, actor, { module: "disputes", action: "assign_dispute", targetType: "dispute", targetId: disputeId, after: data });
    return { success: true, assignment: data };
  }

  if (action === "resolve_refund" || action === "resolve_release") {
    if (!orderId || !note || note.trim().length < 10) {
      throw Object.assign(new Error("Order ID and decision note (10+ chars) required."), { status: 400 });
    }
    const { data: order } = await admin.from("orders").select("*").eq("id", orderId).maybeSingle();
    if (!order) throw Object.assign(new Error("Order not found"), { status: 404 });
    if (actor.userId === order.buyer_id || actor.userId === order.seller_id) {
      throw Object.assign(new Error("Staff cannot decide a dispute they are a party to."), { status: 403 });
    }

    if (action === "resolve_refund" && order.payment_method === "card") {
      const refundSvc = createRefundService({ env, supabaseAdmin: admin });
      const res = await refundSvc.processCardRefund({
        actor,
        body: { orderId, kind: "dispute_refund", reason: note.trim() },
      });
      await writeAuditLog(admin, actor, {
        module: "disputes", action: "resolve_card_dispute_refund", targetType: "dispute",
        targetId: orderId, isFinancial: true, after: res, reason: note.trim(),
      });
      return res;
    }

    if (order.status !== "disputed" || order.escrow_status !== "held") {
      throw Object.assign(new Error("This order has no active held dispute."), { status: 409 });
    }

    // Wallet refund or seller release (with audit trail).
    const mode = order.payment_mode || "live";
    if (action === "resolve_refund") {
      const { error: walletError } = await admin.rpc("admin_wallet_operation", {
        p_user_id: order.buyer_id, p_op: "credit", p_amount: Number(order.amount),
        p_mode: mode, p_actor_id: actor.userId, p_actor_role: actor.staffRole,
        p_reason: `Dispute refund Order #${orderId.slice(0, 8)}: ${note.trim()}`,
      });
      if (walletError) throw mapDatabaseError(walletError, "Wallet operation failed. Check the ledger before retrying.");
      await admin.from("orders").update({
        status: "cancelled", escrow_status: "refunded", dispute_outcome: "refund",
        dispute_summary: note.trim(), cancellation_reason: "Dispute refund", updated_at: new Date().toISOString(),
      }).eq("id", orderId);
      await admin.from("escrow_transactions").insert({ order_id: orderId, action: "refunded", performed_by: actor.userId, details: "Dispute resolved for buyer" });
    } else {
      const { error: walletError } = await admin.rpc("admin_wallet_operation", {
        p_user_id: order.seller_id, p_op: "credit", p_amount: Number(order.seller_net_amount ?? order.amount),
        p_mode: mode, p_actor_id: actor.userId, p_actor_role: actor.staffRole,
        p_reason: `Dispute release Order #${orderId.slice(0, 8)}: ${note.trim()}`,
      });
      if (walletError) throw mapDatabaseError(walletError, "Wallet operation failed. Check the ledger before retrying.");
      await admin.from("orders").update({
        status: "completed", escrow_status: "released", escrow_released_at: new Date().toISOString(),
        dispute_outcome: "release", dispute_summary: note.trim(), updated_at: new Date().toISOString(),
      }).eq("id", orderId);
      await admin.from("escrow_transactions").insert({ order_id: orderId, action: "escrow_released", performed_by: actor.userId, details: "Dispute resolved for seller" });
    }
    await admin.from("disputes").update({
      status: "resolved", safety_outcome: action === "resolve_refund" ? "refund" : "release",
      safety_note: note.trim(), safety_reviewer: actor.userId, safety_closed_at: new Date().toISOString(),
    }).eq("order_id", orderId).eq("status", "open");
    await admin.from("notifications").insert([
      { user_id: order.buyer_id, title: "Dispute resolved", message: `Order #${orderId.slice(0, 8)}: ${note.trim().slice(0, 200)}`, type: "order", link: "/dashboard/orders", read: false },
      { user_id: order.seller_id, title: "Dispute resolved", message: `Order #${orderId.slice(0, 8)}: ${note.trim().slice(0, 200)}`, type: "order", link: "/seller-dashboard/orders", read: false },
    ]);
    const outcomeLabel = action === "resolve_refund" ? "Full refund issued to buyer" : "Escrow released to seller";
    await Promise.all([
      dispatchPaymentEmail({
        admin, userId: order.buyer_id, mode, template: "dispute_resolved",
        payload: { orderId, outcome: outcomeLabel, note: note.trim() }, env,
      }).catch(() => {}),
      dispatchPaymentEmail({
        admin, userId: order.seller_id, mode, template: "dispute_resolved",
        payload: { orderId, outcome: outcomeLabel, note: note.trim() }, env,
      }).catch(() => {}),
    ]);
    await writeAuditLog(admin, actor, {
      module: "disputes", action, targetType: "dispute", targetId: orderId, isFinancial: true, reason: note.trim(),
    });
    return { success: true };
  }

  throw Object.assign(new Error("Unknown dispute action"), { status: 400 });
}

export async function getRevenueModule({ admin }) {
  const [{ data: orders }, { data: settings }, { data: chargebacks }, { data: refundsData }] = await Promise.all([
    admin.from("orders").select("id,amount,status,escrow_status,payment_method,payment_mode,platform_fee_rate,platform_fee_amount,seller_net_amount,created_at").order("created_at", { ascending: false }).limit(2000),
    admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
    admin.rpc("payments_admin_dashboard", { p_view: "chargebacks", p_mode: null, p_limit: 100 }),
    admin.rpc("payments_admin_dashboard", { p_view: "transactions", p_mode: null, p_limit: 100 }),
  ]);

  const list = orders || [];
  const calc = (subset) => {
    const completed = subset.filter((o) => o.status === "completed");
    const grossGmv = completed.reduce((s, o) => s + num(o.amount), 0);
    const grossRev = completed.reduce((s, o) => s + num(o.platform_fee_amount), 0);
    const cardCount = completed.filter((o) => o.payment_method === "card").length;
    const cardVolume = completed.filter((o) => o.payment_method === "card").reduce((s, o) => s + num(o.amount), 0);
    const processingExpenses = cardCount * 0.3 + cardVolume * 0.029;
    const refundsTotal = subset.filter((o) => o.escrow_status === "refunded").reduce((s, o) => s + num(o.amount), 0);
    return {
      grossGmv: Math.round(grossGmv * 100) / 100,
      grossRevenue: Math.round(grossRev * 100) / 100,
      processingExpenses: Math.round(processingExpenses * 100) / 100,
      netRevenue: Math.round(Math.max(0, grossRev - processingExpenses) * 100) / 100,
      refundsTotal: Math.round(refundsTotal * 100) / 100,
      completedOrders: completed.length,
    };
  };

  const live = calc(list.filter((o) => (o.payment_mode || "live") === "live"));
  const sandbox = calc(list.filter((o) => o.payment_mode === "sandbox"));
  const chargebackLosses = (chargebacks?.chargebacks || [])
    .filter((c) => c.status === "lost")
    .reduce((s, c) => s + num(c.amount_usd), 0);

  // Simple 3-month revenue forecast based on last 30d run rate.
  const thirtyDaysAgo = Date.now() - 30 * 86400_000;
  const recent30dRev = list
    .filter((o) => o.status === "completed" && new Date(o.created_at).getTime() >= thirtyDaysAgo)
    .reduce((s, o) => s + num(o.platform_fee_amount), 0);

  return {
    commissionSettings: settings?.commission || {},
    live,
    sandbox,
    chargebackLosses: Math.round(chargebackLosses * 100) / 100,
    refundRecordsCount: (refundsData?.refunds || []).length,
    forecast: {
      monthlyRunRate: Math.round(recent30dRev * 100) / 100,
      quarterlyProjection: Math.round(recent30dRev * 3 * 100) / 100,
      annualProjection: Math.round(recent30dRev * 12 * 100) / 100,
    },
  };
}

export async function mutateRevenueModule({ admin, actor, body }) {
  if (body.action === "update_commission_settings") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "commission", value: body.settings, updated_by: actor.userId },
    });
    if (error) throw new Error(error.message);
    await writeAuditLog(admin, actor, {
      module: "revenue", action: "update_commission_settings", targetType: "setting",
      targetId: "commission", isFinancial: true, after: data, reason: body.reason || "Updated commission rules",
    });
    return { success: true };
  }
  throw Object.assign(new Error("Unknown revenue action"), { status: 400 });
}
