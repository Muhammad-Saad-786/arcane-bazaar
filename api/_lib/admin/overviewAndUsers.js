import { writeAuditLog } from "./rbac.js";
import { assertUuid, mapDatabaseError, sanitizePostgrestTerm } from "../sanitize.js";
import { dispatchPaymentEmail } from "../email.js";

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function getDateWindow(range = "30d", from = null, to = null) {
  const end = to ? new Date(to) : new Date();
  if (Number.isNaN(end.getTime())) return { start: new Date(Date.now() - 30 * 86400_000), end: new Date() };
  let start;
  if (from) {
    start = new Date(from);
  } else {
    const days = { "1d": 1, "7d": 7, "30d": 30, "90d": 90, "365d": 365 }[range] || 30;
    start = new Date(end.getTime() - days * 86400_000);
  }
  if (Number.isNaN(start.getTime())) start = new Date(end.getTime() - 30 * 86400_000);
  return { start, end };
}

export async function getAdminOverview({ admin, range = "30d", from = null, to = null, mode = "all" }) {
  const { start, end } = getDateWindow(range, from, to);

  const [
    { data: profiles },
    { data: orders },
    { data: wallets },
    { data: listings },
    { data: games },
    { data: categories },
    { data: disputes },
    { data: tickets },
    { data: verifications },
    { data: payouts },
    { data: transactions },
    { data: fraudData },
    { data: safetyReports },
  ] = await Promise.all([
    admin.from("profiles").select("id,username,email,role,region,verified_seller,kyc_verified,kyc_provider,banned,is_online,last_seen,rating,total_sales,completed_orders,created_at"),
    admin.from("orders").select("id,buyer_id,seller_id,listing_id,amount,currency,status,escrow_status,payment_method,payment_mode,platform_fee_amount,seller_net_amount,stripe_refund_id,stripe_dispute_status,created_at,updated_at,escrow_released_at").order("created_at", { ascending: false }).limit(2000),
    admin.from("wallets").select("id,user_id,balance,sandbox_balance,frozen_balance,reserved_balance"),
    admin.from("listings").select("id,seller_id,game_id,category_id,title,price,status,approval_status,quantity,is_featured,views,sales,created_at").limit(2000),
    admin.from("games").select("id,name,slug,icon,is_active"),
    admin.from("listing_categories").select("id,name,type,game_id"),
    admin.from("disputes").select("id,order_id,status,reason,created_at"),
    admin.from("support_tickets").select("id,status,priority,category,subject:summary,created_at"),
    admin.from("seller_verifications").select("id,seller_id,status,provider,submitted_at"),
    admin.from("seller_payouts").select("id,seller_id,payment_mode,amount_usd,status,requested_at").limit(500),
    admin.from("transactions").select("id,seller_id,amount,type,status,payment_mode,created_at").eq("type", "withdrawal").eq("status", "pending"),
    admin.rpc("payments_admin_dashboard", { p_view: "overview", p_mode: mode === "all" ? null : mode }),
    admin.rpc("admin_query_private", { p_table: "safety_reports", p_limit: 100, p_offset: 0 }),
  ]);

  const profList = profiles || [];
  const profById = new Map(profList.map((p) => [p.id, p]));
  const gameById = new Map((games || []).map((g) => [g.id, g]));
  const catById = new Map((categories || []).map((c) => [c.id, c]));
  const listingById = new Map((listings || []).map((l) => [l.id, l]));

  const allOrders = (orders || []).filter((o) =>
    mode === "all" ? true : (o.payment_mode || "live") === mode,
  );
  const windowOrders = allOrders.filter((o) => {
    const t = new Date(o.created_at).getTime();
    return t >= start.getTime() && t <= end.getTime();
  });

  const nonCancelled = windowOrders.filter((o) => o.status !== "cancelled");
  const completed = windowOrders.filter((o) => o.status === "completed");
  const gmv = nonCancelled.reduce((s, o) => s + num(o.amount), 0);
  const platformRevenue = completed.reduce((s, o) => s + num(o.platform_fee_amount), 0);
  const cardOrders = nonCancelled.filter((o) => o.payment_method === "card");
  const estStripeFees = cardOrders.reduce((s, o) => s + num(o.amount) * 0.029 + 0.3, 0);
  const netProfit = Math.max(0, platformRevenue - estStripeFees);
  const completionRate = windowOrders.length
    ? Math.round((completed.length / windowOrders.length) * 1000) / 10
    : 0;

  const heldEscrow = allOrders
    .filter((o) => o.escrow_status === "held")
    .reduce((s, o) => s + num(o.amount), 0);

  const buyersCount = profList.filter((p) => p.role === "buyer" || !p.verified_seller).length;
  const sellersCount = profList.filter((p) => p.verified_seller || p.role === "seller").length;
  const dayAgo = Date.now() - 86400_000;
  const activeUsers = profList.filter(
    (p) => p.is_online || (p.last_seen && new Date(p.last_seen).getTime() > dayAgo),
  ).length;
  const onlineSellers = profList.filter(
    (p) => (p.verified_seller || p.role === "seller") && p.is_online,
  ).length;

  const pendingWithdrawalsCount =
    (transactions || []).length +
    (payouts || []).filter((p) => p.status === "processing" || p.status === "pending").length;
  const pendingWithdrawalsUsd =
    (transactions || []).reduce((s, t) => s + Math.abs(num(t.amount)), 0) +
    (payouts || [])
      .filter((p) => p.status === "processing" || p.status === "pending")
      .reduce((s, p) => s + num(p.amount_usd), 0);

  // Build clean time-series buckets (daily up to 31d, else monthly)
  const spanDays = Math.max(1, Math.ceil((end - start) / 86400_000));
  const useMonthly = spanDays > 60;
  const bucketMap = new Map();
  if (useMonthly) {
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    while (cursor <= end) {
      const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`;
      bucketMap.set(key, { label: key, gmv: 0, revenue: 0, orders: 0 });
      cursor.setMonth(cursor.getMonth() + 1);
    }
  } else {
    const count = Math.min(spanDays, 31);
    for (let i = count - 1; i >= 0; i -= 1) {
      const d = new Date(end.getTime() - i * 86400_000);
      const key = d.toISOString().slice(0, 10);
      bucketMap.set(key, { label: key.slice(5), date: key, gmv: 0, revenue: 0, orders: 0 });
    }
  }

  for (const o of nonCancelled) {
    const key = useMonthly ? o.created_at.slice(0, 7) : o.created_at.slice(0, 10);
    const b = bucketMap.get(key);
    if (b) {
      b.gmv = Math.round((b.gmv + num(o.amount)) * 100) / 100;
      b.revenue = Math.round((b.revenue + num(o.platform_fee_amount)) * 100) / 100;
      b.orders += 1;
    }
  }

  // Top games, categories, sellers, and regional sales distribution
  const gameTotals = new Map();
  const catTotals = new Map();
  const sellerTotals = new Map();
  const regionTotals = new Map();

  for (const o of nonCancelled) {
    const listing = listingById.get(o.listing_id);
    const gameName = gameById.get(listing?.game_id)?.name || "Other";
    const catName = catById.get(listing?.category_id)?.type || "other";
    const sellerProf = profById.get(o.seller_id);
    const buyerProf = profById.get(o.buyer_id);
    const sellerName = sellerProf?.username || o.seller_id?.slice(0, 8) || "Unknown";
    const region = buyerProf?.region || listing?.region || "Unspecified";

    gameTotals.set(gameName, (gameTotals.get(gameName) || 0) + num(o.amount));
    catTotals.set(catName, (catTotals.get(catName) || 0) + num(o.amount));
    const sCur = sellerTotals.get(o.seller_id) || { id: o.seller_id, name: sellerName, gmv: 0, orders: 0, rating: num(sellerProf?.rating) };
    sCur.gmv += num(o.amount);
    sCur.orders += 1;
    sellerTotals.set(o.seller_id, sCur);
    regionTotals.set(region, (regionTotals.get(region) || 0) + num(o.amount));
  }

  const toTop = (map, lim = 6) =>
    [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, lim)
      .map(([name, value]) => ({ name, value: Math.round(value * 100) / 100 }));

  const topSellers = [...sellerTotals.values()]
    .sort((a, b) => b.gmv - a.gmv)
    .slice(0, 6)
    .map((s) => ({ ...s, gmv: Math.round(s.gmv * 100) / 100 }));

  // Live activity feed (latest orders, disputes, tickets, verifications)
  const feed = [
    ...allOrders.slice(0, 8).map((o) => ({
      id: `ord-${o.id}`,
      kind: "order",
      title: `Order #${o.id.slice(0, 8)} (${o.status})`,
      detail: `${profById.get(o.buyer_id)?.username || "Buyer"} → ${profById.get(o.seller_id)?.username || "Seller"} · $${num(o.amount).toFixed(2)}`,
      mode: o.payment_mode || "live",
      created_at: o.created_at,
    })),
    ...(disputes || []).slice(0, 4).map((d) => ({
      id: `dsp-${d.id}`,
      kind: "dispute",
      title: `Dispute (${d.status})`,
      detail: d.reason || "Order dispute",
      created_at: d.created_at,
    })),
    ...(verifications || []).slice(0, 4).map((v) => ({
      id: `kyc-${v.id}`,
      kind: "kyc",
      title: `Seller KYC (${v.status})`,
      detail: profById.get(v.seller_id)?.username || v.seller_id?.slice(0, 8),
      created_at: v.submitted_at,
    })),
  ]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 12);

  const walletTotals = (wallets || []).reduce(
    (acc, w) => {
      acc.live += num(w.balance);
      acc.sandbox += num(w.sandbox_balance);
      acc.frozen += num(w.frozen_balance);
      return acc;
    },
    { live: 0, sandbox: 0, frozen: 0 },
  );

  return {
    range: { from: start.toISOString(), to: end.toISOString(), key: range, mode },
    kpis: {
      totalUsers: profList.length,
      buyersCount,
      sellersCount,
      activeUsers,
      onlineSellers,
      gmv: Math.round(gmv * 100) / 100,
      platformRevenue: Math.round(platformRevenue * 100) / 100,
      netProfit: Math.round(netProfit * 100) / 100,
      totalOrders: windowOrders.length,
      completedOrders: completed.length,
      completionRate,
      heldEscrow: Math.round(heldEscrow * 100) / 100,
      pendingWithdrawalsCount,
      pendingWithdrawalsUsd: Math.round(pendingWithdrawalsUsd * 100) / 100,
      pendingRefundsCount: allOrders.filter((o) => o.status === "disputed" && o.escrow_status === "held").length,
      openDisputes: (disputes || []).filter((d) => d.status === "open").length,
      openTickets: (tickets || []).filter((t) => t.status !== "resolved" && t.status !== "closed").length,
      pendingKyc: (verifications || []).filter((v) => v.status === "pending").length,
      suspiciousAlerts: Number(fraudData?.counts?.open_fraud_alerts || 0),
      openChargebacks: Number(fraudData?.counts?.open_chargebacks || 0),
      openReports: (safetyReports || []).filter((r) => r.state === "open").length,
      activeListings: (listings || []).filter((l) => l.status === "active" && l.approval_status === "approved").length,
      walletTotals: {
        live: Math.round(walletTotals.live * 100) / 100,
        sandbox: Math.round(walletTotals.sandbox * 100) / 100,
        frozen: Math.round(walletTotals.frozen * 100) / 100,
      },
    },
    series: [...bucketMap.values()],
    topGames: toTop(gameTotals),
    topCategories: toTop(catTotals),
    topSellers,
    regionDistribution: toTop(regionTotals, 8),
    activityFeed: feed,
  };
}

export async function globalAdminSearch({ admin, q }) {
  const term = sanitizePostgrestTerm(q, 80);
  if (term.length < 2) return { users: [], orders: [], listings: [], transactions: [] };
  const like = `%${term}%`;

  const [{ data: users }, { data: listings }, { data: orders }, { data: sessions }] = await Promise.all([
    admin.from("profiles").select("id,username,email,role,verified_seller,banned").or(`username.ilike.${like},email.ilike.${like}`).limit(8),
    admin.from("listings").select("id,title,price,status,approval_status").ilike("title", like).limit(8),
    admin.from("orders").select("id,amount,status,payment_method,payment_mode,stripe_payment_intent_id,created_at").order("created_at", { ascending: false }).limit(200),
    admin.from("payment_sessions").select("id,kind,amount_usd,status,payment_mode,stripe_checkout_session_id,stripe_payment_intent_id,created_at").order("created_at", { ascending: false }).limit(200),
  ]);

  const lower = term.toLowerCase();
  const matchedOrders = (orders || [])
    .filter(
      (o) =>
        o.id.toLowerCase().includes(lower) ||
        (o.stripe_payment_intent_id || "").toLowerCase().includes(lower),
    )
    .slice(0, 8);
  const matchedSessions = (sessions || [])
    .filter(
      (s) =>
        s.id.toLowerCase().includes(lower) ||
        (s.stripe_checkout_session_id || "").toLowerCase().includes(lower) ||
        (s.stripe_payment_intent_id || "").toLowerCase().includes(lower),
    )
    .slice(0, 8);

  return {
    users: users || [],
    listings: listings || [],
    orders: matchedOrders,
    transactions: matchedSessions,
  };
}

export async function getBuyers({ admin }) {
  const [
    { data: profiles },
    { data: wallets },
    { data: orders },
    { data: controls },
    { data: signIns },
    { data: notes },
  ] = await Promise.all([
    admin.from("profiles").select("id,username,email,role,region,phone,banned,verified_seller,kyc_verified,trust_score,loyalty_points,loyalty_tier,dispute_count,is_online,last_seen,created_at").order("created_at", { ascending: false }).limit(500),
    admin.from("wallets").select("id,user_id,balance,sandbox_balance,frozen_balance,reserved_balance"),
    admin.from("orders").select("id,buyer_id,amount,status,escrow_status,payment_method,payment_mode,stripe_dispute_id,created_at").limit(2000),
    admin.rpc("admin_query_private", { p_table: "user_controls", p_limit: 500, p_offset: 0 }),
    admin.rpc("admin_query_private", { p_table: "safety_sign_ins", p_limit: 500, p_offset: 0 }),
    admin.rpc("admin_query_private", { p_table: "internal_notes", p_limit: 300, p_offset: 0 }),
  ]);

  const walletByUser = new Map((wallets || []).map((w) => [w.user_id, w]));
  const ctrlByUser = new Map((controls || []).map((c) => [c.user_id, c]));

  const statsByBuyer = new Map();
  for (const o of orders || []) {
    const s = statsByBuyer.get(o.buyer_id) || { orders: 0, spent: 0, refunds: 0, disputes: 0, chargebacks: 0 };
    s.orders += 1;
    if (o.status !== "cancelled") s.spent += num(o.amount);
    if (o.escrow_status === "refunded") s.refunds += 1;
    if (o.status === "disputed") s.disputes += 1;
    if (o.stripe_dispute_id) s.chargebacks += 1;
    statsByBuyer.set(o.buyer_id, s);
  }

  const loginsByUser = new Map();
  for (const l of signIns || []) {
    const arr = loginsByUser.get(l.actor) || [];
    arr.push(l);
    loginsByUser.set(l.actor, arr);
  }

  const notesByUser = new Map();
  for (const n of (notes || []).filter((x) => x.target_type === "user")) {
    const arr = notesByUser.get(n.target_id) || [];
    arr.push(n);
    notesByUser.set(n.target_id, arr);
  }

  const rows = (profiles || []).map((p) => {
    const w = walletByUser.get(p.id);
    const c = ctrlByUser.get(p.id) || {};
    const s = statsByBuyer.get(p.id) || { orders: 0, spent: 0, refunds: 0, disputes: 0, chargebacks: 0 };
    const logins = (loginsByUser.get(p.id) || []).slice(0, 10);
    const computedRisk = Math.min(
      100,
      (p.banned ? 85 : 0) +
        (c.blacklisted ? 90 : 0) +
        s.chargebacks * 40 +
        s.disputes * 15 +
        (c.warnings_count || 0) * 12 +
        (logins.filter((x) => x.unfamiliar).length * 10),
    );
    return {
      ...p,
      wallet: w || { balance: 0, sandbox_balance: 0, frozen_balance: 0, reserved_balance: 0 },
      controls: c,
      stats: { ...s, spent: Math.round(s.spent * 100) / 100 },
      risk_score: c.risk_override ?? computedRisk,
      recent_logins: logins,
      notes: notesByUser.get(p.id) || [],
    };
  });

  return { buyers: rows };
}

export async function getBuyerDetail({ admin, userId }) {
  const safeUserId = assertUuid(userId, "userId");
  const [{ data: orders }, { data: wallet }, { data: disputes }, { data: sessions }] = await Promise.all([
    admin.from("orders").select("id,amount,status,escrow_status,payment_method,payment_mode,created_at,listing_id").eq("buyer_id", safeUserId).order("created_at", { ascending: false }).limit(50),
    admin.from("wallets").select("id,balance,sandbox_balance,frozen_balance,reserved_balance").eq("user_id", safeUserId).maybeSingle(),
    admin.from("disputes").select("id,order_id,reason,status,safety_outcome,created_at").eq("buyer_id", safeUserId).order("created_at", { ascending: false }).limit(25),
    admin.from("payment_sessions").select("id,kind,amount_usd,status,payment_mode,three_d_secure_status,risk_score,ip_hash,created_at").eq("user_id", safeUserId).order("created_at", { ascending: false }).limit(25),
  ]);
  let ledger = [];
  if (wallet?.id) {
    const { data } = await admin.from("wallet_transactions").select("*").eq("wallet_id", wallet.id).order("created_at", { ascending: false }).limit(50);
    ledger = data || [];
  }
  return { orders: orders || [], wallet, ledger, disputes: disputes || [], sessions: sessions || [] };
}

export async function mutateBuyer({ admin, actor, body }) {
  const { action, reason, note, warningMessage } = body;
  const userId = assertUuid(body.userId, "userId");

  const { data: beforeProf } = await admin.from("profiles").select("id,username,email,role,banned").eq("id", userId).maybeSingle();
  if (!beforeProf) throw Object.assign(new Error("User not found"), { status: 404 });

  if (action === "add_note") {
    if (!note || note.trim().length < 3) throw Object.assign(new Error("Note too short"), { status: 400 });
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "add_internal_note",
      p_payload: { target_type: "user", target_id: userId, author_id: actor.userId, body: note.trim() },
    });
    if (error) throw new Error(error.message);
    return { success: true, note: data };
  }

  if (action === "warn") {
    const msg = String(warningMessage || reason || "").trim();
    if (msg.length < 5) throw Object.assign(new Error("Warning message required"), { status: 400 });
    const { data: existing } = await admin.rpc("admin_query_private", { p_table: "user_controls", p_limit: 500, p_offset: 0 });
    const prev = (existing || []).find((c) => c.user_id === userId);
    const nextWarnings = Number(prev?.warnings_count || 0) + 1;
    await admin.rpc("admin_mutate_private", {
      p_op: "upsert_user_controls",
      p_payload: { user_id: userId, warnings_count: nextWarnings, updated_by: actor.userId },
    });
    await admin.from("notifications").insert({
      user_id: userId,
      title: "Account Warning",
      message: msg.slice(0, 500),
      type: "security",
      link: "/safety",
      read: false,
    });
    await writeAuditLog(admin, actor, {
      module: "buyers", action: "warn_user", targetType: "user", targetId: userId,
      before: { warnings_count: prev?.warnings_count || 0 }, after: { warnings_count: nextWarnings }, reason: msg,
    });
    return { success: true, warnings_count: nextWarnings };
  }

  if (action === "suspend" || action === "unsuspend") {
    if (beforeProf.role === "admin") throw Object.assign(new Error("Cannot suspend an admin account"), { status: 403 });
    if (!reason || reason.trim().length < 10) throw Object.assign(new Error("Audit reason required (10+ characters)"), { status: 400 });
    const banned = action === "suspend";
    const { error } = await admin.from("profiles").update({ banned, updated_at: new Date().toISOString() }).eq("id", userId);
    if (error) throw new Error(error.message);
    await admin.from("notifications").insert({
      user_id: userId,
      title: banned ? "Account Restricted" : "Account Reinstated",
      message: reason.trim().slice(0, 500),
      type: "security",
      link: "/safety",
      read: false,
    });
    await writeAuditLog(admin, actor, {
      module: "buyers", action, targetType: "user", targetId: userId,
      before: { banned: beforeProf.banned }, after: { banned }, reason: reason.trim(),
    });
    return { success: true, banned };
  }

  if (action === "blacklist" || action === "unblacklist") {
    if (beforeProf.role === "admin") throw Object.assign(new Error("Cannot blacklist an admin account"), { status: 403 });
    if (!reason || reason.trim().length < 10) throw Object.assign(new Error("Audit reason required (10+ characters)"), { status: 400 });
    const blacklisted = action === "blacklist";
    await admin.rpc("admin_mutate_private", {
      p_op: "upsert_user_controls",
      p_payload: { user_id: userId, blacklisted, blacklist_reason: blacklisted ? reason.trim() : "", updated_by: actor.userId },
    });
    if (blacklisted) {
      await admin.from("profiles").update({ banned: true, updated_at: new Date().toISOString() }).eq("id", userId);
    }
    await writeAuditLog(admin, actor, {
      module: "buyers", action, targetType: "user", targetId: userId,
      before: { banned: beforeProf.banned }, after: { blacklisted, banned: blacklisted ? true : beforeProf.banned }, reason: reason.trim(),
    });
    return { success: true, blacklisted };
  }

  if (action === "recovery_reset") {
    if (!beforeProf.email) throw Object.assign(new Error("User has no email address"), { status: 400 });
    const { error } = await admin.auth.admin.generateLink({ type: "recovery", email: beforeProf.email });
    if (error) throw new Error(error.message);
    await writeAuditLog(admin, actor, {
      module: "buyers", action: "recovery_reset", targetType: "user", targetId: userId,
      reason: reason || "Admin triggered password recovery assistance",
    });
    return { success: true, message: "Recovery link generated for account." };
  }

  throw Object.assign(new Error("Unknown buyer action"), { status: 400 });
}

export async function getSellers({ admin }) {
  const [
    { data: profiles },
    { data: verifications },
    { data: orders },
    { data: listings },
    { data: connectAccts },
    { data: controls },
    { data: notes },
  ] = await Promise.all([
    admin.from("profiles").select("id,username,email,role,region,verified_seller,kyc_verified,kyc_provider,kyc_date,banned,is_online,rating,total_sales,completed_orders,cancelled_orders,dispute_count,delivery_time,vacation_mode,created_at").order("created_at", { ascending: false }).limit(500),
    admin.from("seller_verifications").select("*").order("submitted_at", { ascending: false }).limit(300),
    admin.from("orders").select("id,seller_id,amount,status,escrow_status,platform_fee_amount,seller_net_amount,payment_mode,created_at").limit(2000),
    admin.from("listings").select("id,seller_id,status,approval_status").limit(2000),
    admin.from("seller_payout_accounts").select("seller_id,payment_mode,details_submitted,payouts_enabled,updated_at"),
    admin.rpc("admin_query_private", { p_table: "user_controls", p_limit: 500, p_offset: 0 }),
    admin.rpc("admin_query_private", { p_table: "internal_notes", p_limit: 300, p_offset: 0 }),
  ]);

  const ctrlByUser = new Map((controls || []).map((c) => [c.user_id, c]));
  const connectByUser = new Map();
  for (const a of connectAccts || []) {
    const arr = connectByUser.get(a.seller_id) || [];
    arr.push(a);
    connectByUser.set(a.seller_id, arr);
  }
  const metrics = new Map();
  for (const o of orders || []) {
    const m = metrics.get(o.seller_id) || { total: 0, completed: 0, cancelled: 0, disputed: 0, revenue: 0, fees: 0 };
    m.total += 1;
    if (o.status === "completed") {
      m.completed += 1;
      m.revenue += num(o.seller_net_amount ?? o.amount);
      m.fees += num(o.platform_fee_amount);
    }
    if (o.status === "cancelled") m.cancelled += 1;
    if (o.status === "disputed") m.disputed += 1;
    metrics.set(o.seller_id, m);
  }
  const activeListingsBySeller = new Map();
  for (const l of listings || []) {
    if (l.status === "active" && l.approval_status === "approved") {
      activeListingsBySeller.set(l.seller_id, (activeListingsBySeller.get(l.seller_id) || 0) + 1);
    }
  }
  const verBySeller = new Map();
  for (const v of verifications || []) {
    if (!verBySeller.has(v.seller_id)) verBySeller.set(v.seller_id, v);
  }

  const sellerProfiles = (profiles || []).filter(
    (p) => p.role === "seller" || p.verified_seller || verBySeller.has(p.id),
  );

  const sellers = sellerProfiles.map((p) => {
    const m = metrics.get(p.id) || { total: 0, completed: 0, cancelled: 0, disputed: 0, revenue: 0, fees: 0 };
    const completionRate = m.total ? Math.round((m.completed / m.total) * 100) : 100;
    const cancellationRate = m.total ? Math.round((m.cancelled / m.total) * 100) : 0;
    return {
      ...p,
      controls: ctrlByUser.get(p.id) || {},
      verification: verBySeller.get(p.id) || null,
      connect_accounts: connectByUser.get(p.id) || [],
      active_listings: activeListingsBySeller.get(p.id) || 0,
      metrics: {
        ...m,
        revenue: Math.round(m.revenue * 100) / 100,
        fees: Math.round(m.fees * 100) / 100,
        completionRate,
        cancellationRate,
      },
      notes: (notes || []).filter((n) => n.target_type === "seller" && n.target_id === p.id),
    };
  });

  return { sellers, pendingVerifications: (verifications || []).filter((v) => v.status === "pending") };
}

export async function mutateSeller({ admin, actor, body }) {
  const { action, verificationId, reason } = body;
  const sellerId = assertUuid(body.sellerId, "sellerId");

  const { data: before } = await admin.from("profiles").select("id,role,verified_seller,kyc_verified,kyc_provider,banned").eq("id", sellerId).maybeSingle();
  if (!before) throw Object.assign(new Error("Seller not found"), { status: 404 });

  if (action === "approve_kyc" || action === "reject_kyc") {
    const approved = action === "approve_kyc";
    if (!approved && (!reason || reason.trim().length < 10)) {
      throw Object.assign(new Error("Rejection reason required (10+ characters)"), { status: 400 });
    }
    if (verificationId) {
      await admin.from("seller_verifications").update({
        status: approved ? "approved" : "rejected",
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }).eq("id", verificationId);
    }
    await admin.from("profiles").update({
      role: approved ? (before.role === "admin" ? "admin" : "seller") : before.role,
      verified_seller: approved,
      kyc_verified: approved,
      kyc_provider: approved ? (before.kyc_provider || "persona") : before.kyc_provider,
      kyc_date: approved ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    }).eq("id", sellerId);

    await admin.from("notifications").insert({
      user_id: sellerId,
      title: approved ? "Seller verification approved" : "Seller verification rejected",
      message: approved ? "Your seller account is now verified and ready to list." : reason.trim().slice(0, 500),
      type: "order",
      link: approved ? "/seller-dashboard" : "/verify/seller-details",
      read: false,
    });
    await dispatchPaymentEmail({
      admin,
      userId: sellerId,
      mode: "live",
      template: approved ? "kyc_approved" : "kyc_rejected",
      payload: { reason: reason || "" },
    }).catch(() => {});
    await writeAuditLog(admin, actor, {
      module: "sellers", action, targetType: "seller", targetId: sellerId,
      before, after: { verified_seller: approved, kyc_verified: approved }, reason: reason || "KYC reviewed",
    });
    return { success: true };
  }

  if (action === "update_controls") {
    const payload = {
      user_id: sellerId,
      custom_commission_rate: body.customCommissionRate ?? "",
      max_active_listings: body.maxActiveListings ?? "",
      selling_suspended_until: body.sellingSuspendedUntil ?? "",
      payout_hold: body.payoutHold,
      payout_hold_reason: body.payoutHoldReason,
      featured_seller: body.featuredSeller,
      seller_badge: body.sellerBadge,
      updated_by: actor.userId,
    };
    const { data, error } = await admin.rpc("admin_mutate_private", { p_op: "upsert_user_controls", p_payload: payload });
    if (error) throw mapDatabaseError(error, "Could not update seller controls.");
    await writeAuditLog(admin, actor, {
      module: "sellers", action: "update_seller_controls", targetType: "seller", targetId: sellerId,
      after: data, reason: reason || "Updated seller operational controls",
    });
    return { success: true, controls: data };
  }

  if (action === "add_note") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "add_internal_note",
      p_payload: { target_type: "seller", target_id: sellerId, author_id: actor.userId, body: String(body.note || "").trim() },
    });
    if (error) throw new Error(error.message);
    return { success: true, note: data };
  }

  throw Object.assign(new Error("Unknown seller action"), { status: 400 });
}
