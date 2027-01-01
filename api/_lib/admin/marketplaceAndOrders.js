import { writeAuditLog } from "./rbac.js";
import { createRefundService } from "../refundService.js";
import { assertUuid, mapDatabaseError, safeUrlOrPath } from "../sanitize.js";
import { dispatchPaymentEmail } from "../email.js";

const PROHIBITED_RE = /\b(hack|cheat|stolen|cracked|phish|whatsapp|telegram|carding|bypass|scam)\b/i;

export async function getListings({ admin }) {
  const [{ data: listings }, { data: games }, { data: categories }, { data: profiles }, { data: reports }] =
    await Promise.all([
      admin.from("listings").select("id,seller_id,game_id,category_id,title,description,price,currency,status,approval_status,is_featured,featured_until,expires_at,views,sales,quantity,delivery_type,delivery_time,region,platform,created_at,updated_at").order("created_at", { ascending: false }).limit(800),
      admin.from("games").select("id,name,slug"),
      admin.from("listing_categories").select("id,name,type"),
      admin.from("profiles").select("id,username,verified_seller"),
      admin.rpc("admin_query_private", { p_table: "safety_reports", p_limit: 200, p_offset: 0 }),
    ]);

  const gameById = new Map((games || []).map((g) => [g.id, g]));
  const catById = new Map((categories || []).map((c) => [c.id, c]));
  const profById = new Map((profiles || []).map((p) => [p.id, p]));

  // Duplicate title & category price median calculation for automated flags.
  const titleCounts = new Map();
  const pricesByCat = new Map();
  for (const l of listings || []) {
    const key = `${l.seller_id}:${String(l.title || "").trim().toLowerCase()}`;
    titleCounts.set(key, (titleCounts.get(key) || 0) + 1);
    const arr = pricesByCat.get(l.category_id) || [];
    arr.push(Number(l.price || 0));
    pricesByCat.set(l.category_id, arr);
  }
  const avgByCat = new Map();
  for (const [cid, arr] of pricesByCat.entries()) {
    const avg = arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
    avgByCat.set(cid, avg);
  }

  const reportCountByListing = new Map();
  for (const r of reports || []) {
    if (r.kind === "listing" && r.state === "open") {
      reportCountByListing.set(r.target, (reportCountByListing.get(r.target) || 0) + 1);
    }
  }

  const rows = (listings || []).map((l) => {
    const flags = [];
    const dupKey = `${l.seller_id}:${String(l.title || "").trim().toLowerCase()}`;
    if ((titleCounts.get(dupKey) || 0) > 1) flags.push("duplicate_title");
    if (PROHIBITED_RE.test(`${l.title || ""} ${l.description || ""}`)) flags.push("prohibited_terms");
    const catAvg = avgByCat.get(l.category_id) || 0;
    if (catAvg > 10 && Number(l.price) > 0 && (Number(l.price) < catAvg * 0.25 || Number(l.price) > catAvg * 4)) {
      flags.push("price_anomaly");
    }
    if (l.quantity !== null && Number(l.quantity) <= 0 && l.status === "active") {
      flags.push("zero_inventory");
    }
    const openReports = reportCountByListing.get(l.id) || 0;
    if (openReports > 0) flags.push("reported");

    return {
      ...l,
      game_name: gameById.get(l.game_id)?.name || "Unknown",
      category_name: catById.get(l.category_id)?.name || "Offer",
      category_type: catById.get(l.category_id)?.type || "other",
      seller_username: profById.get(l.seller_id)?.username || "Unknown",
      open_reports: openReports,
      flags,
    };
  });

  return { listings: rows };
}

export async function mutateListing({ admin, actor, body }) {
  const { action, listingId, listingIds, reason } = body;
  const ids = Array.isArray(listingIds) && listingIds.length ? listingIds : listingId ? [listingId] : [];
  if (!ids.length) throw Object.assign(new Error("Select at least one listing."), { status: 400 });

  const nowIso = new Date().toISOString();
  let updates;

  if (action === "approve") updates = { approval_status: "approved", status: "active", updated_at: nowIso };
  else if (action === "reject" || action === "suspend") updates = { approval_status: "pending", status: "hidden", updated_at: nowIso };
  else if (action === "feature") updates = { is_featured: true, featured_until: body.featuredUntil || new Date(Date.now() + 7 * 86400_000).toISOString(), updated_at: nowIso };
  else if (action === "unfeature") updates = { is_featured: false, featured_until: null, updated_at: nowIso };
  else if (action === "set_expiration") updates = { expires_at: body.expiresAt || null, updated_at: nowIso };
  else if (action === "remove") updates = { approval_status: "rejected", status: "removed", updated_at: nowIso };
  else throw Object.assign(new Error("Unknown listing action"), { status: 400 });

  const { data: before } = await admin.from("listings").select("id,seller_id,title,status,approval_status,is_featured").in("id", ids);
  const { error } = await admin.from("listings").update(updates).in("id", ids);
  if (error) throw new Error(error.message);

  // Notify affected sellers for moderation decisions.
  if (["reject", "suspend", "remove"].includes(action)) {
    const notifRows = (before || []).map((l) => ({
      user_id: l.seller_id,
      title: `Listing ${action === "remove" ? "removed" : "placed on hold"}`,
      message: `${l.title}${reason ? ` — ${reason.slice(0, 300)}` : ""}`,
      type: "security",
      link: "/seller-dashboard/listings",
      read: false,
    }));
    if (notifRows.length) await admin.from("notifications").insert(notifRows);
  }

  await writeAuditLog(admin, actor, {
    module: "listings", action: ids.length > 1 ? `bulk_${action}` : action,
    targetType: "listing", targetId: ids.length === 1 ? ids[0] : `${ids.length}_listings`,
    before: before?.slice(0, 10), after: updates, reason: reason || `Listing ${action}`,
  });

  return { success: true, count: ids.length };
}

export async function getGames({ admin }) {
  const [{ data: games }, { data: categories }, { data: settings }, { data: listings }] = await Promise.all([
    admin.from("games").select("*").order("sort_order", { ascending: true }).order("name", { ascending: true }),
    admin.from("listing_categories").select("*").order("name", { ascending: true }),
    admin.rpc("admin_query_private", { p_table: "game_settings", p_limit: 500, p_offset: 0 }),
    admin.from("listings").select("game_id,status").limit(2000),
  ]);

  const settingsByGame = new Map((settings || []).map((s) => [s.game_id, s]));
  const catsByGame = new Map();
  for (const c of categories || []) {
    const arr = catsByGame.get(c.game_id) || [];
    arr.push(c);
    catsByGame.set(c.game_id, arr);
  }
  const listingCount = new Map();
  for (const l of listings || []) {
    if (l.status === "active") listingCount.set(l.game_id, (listingCount.get(l.game_id) || 0) + 1);
  }

  return {
    games: (games || []).map((g) => ({
      ...g,
      settings: settingsByGame.get(g.id) || {
        trading_enabled: true,
        is_trending: false,
        commission_rate: null,
        supported_platforms: ["PC", "Mobile", "Console"],
        supported_regions: ["Global", "NA", "EU", "SEA", "MENA"],
        custom_attributes: [],
      },
      categories: catsByGame.get(g.id) || [],
      active_listings: listingCount.get(g.id) || 0,
    })),
    categories: categories || [],
  };
}

export async function mutateGame({ admin, actor, body }) {
  const { action } = body;

  if (action === "create_game" || action === "update_game") {
    const payload = {
      name: String(body.name || "").trim(),
      slug: String(body.slug || body.name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      icon: safeUrlOrPath(body.icon, "") || null,
      banner: safeUrlOrPath(body.banner, "") || null,
      description: body.description || null,
      is_active: body.is_active !== false,
      sort_order: Number(body.sort_order || 0),
    };
    if (!payload.name || !payload.slug) throw Object.assign(new Error("Game name and slug are required."), { status: 400 });

    let saved;
    if (action === "update_game" && body.id) {
      const gameId = assertUuid(body.id, "gameId");
      const { data, error } = await admin.from("games").update(payload).eq("id", gameId).select("*").single();
      if (error) throw mapDatabaseError(error, "Could not update game.");
      saved = data;
    } else {
      const { data, error } = await admin.from("games").insert(payload).select("*").single();
      if (error) throw mapDatabaseError(error, "Could not create game.");
      saved = data;
    }

    if (body.settings) {
      const { error: setErr } = await admin.rpc("admin_mutate_private", {
        p_op: "upsert_game_settings",
        p_payload: { game_id: saved.id, ...body.settings, updated_by: actor.userId },
      });
      if (setErr) throw mapDatabaseError(setErr, "Could not save game settings.");
    }

    await writeAuditLog(admin, actor, {
      module: "games", action, targetType: "game", targetId: saved.id,
      after: { ...saved, settings: body.settings }, reason: body.reason || `${action}: ${saved.name}`,
    });
    return { success: true, game: saved };
  }

  if (action === "delete_game") {
    const gameId = assertUuid(body.id, "gameId");
    const { error } = await admin.from("games").update({ is_active: false }).eq("id", gameId);
    if (error) throw mapDatabaseError(error, "Could not disable game.");
    await writeAuditLog(admin, actor, {
      module: "games", action: "disable_game", targetType: "game", targetId: gameId, reason: body.reason || "Disabled game",
    });
    return { success: true };
  }

  if (action === "upsert_category") {
    const gameId = assertUuid(body.game_id, "game_id");
    const cat = {
      game_id: gameId,
      name: String(body.name || "").trim(),
      slug: String(body.slug || body.name || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      type: body.type || "account",
      icon: safeUrlOrPath(body.icon, "") || null,
      is_active: body.is_active !== false,
    };
    if (!cat.name || !cat.slug) throw Object.assign(new Error("Category name is required."), { status: 400 });
    const query = body.id
      ? admin.from("listing_categories").update(cat).eq("id", assertUuid(body.id, "categoryId")).select("*").single()
      : admin.from("listing_categories").insert(cat).select("*").single();
    const { data, error } = await query;
    if (error) throw mapDatabaseError(error, "Could not save category.");
    await writeAuditLog(admin, actor, {
      module: "games", action: "upsert_category", targetType: "category", targetId: data.id, after: data,
    });
    return { success: true, category: data };
  }

  throw Object.assign(new Error("Unknown games action"), { status: 400 });
}

export async function getOrders({ admin }) {
  const [{ data: orders }, { data: profiles }, { data: listings }] = await Promise.all([
    admin.from("orders").select("*").order("created_at", { ascending: false }).limit(800),
    admin.from("profiles").select("id,username,email"),
    admin.from("listings").select("id,title,delivery_time,game_id"),
  ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  const listingById = new Map((listings || []).map((l) => [l.id, l]));
  const now = Date.now();

  const rows = (orders || []).map((o) => {
    const deadlineMs = o.delivery_deadline
      ? new Date(o.delivery_deadline).getTime()
      : new Date(o.created_at).getTime() + 24 * 3600_000;
    const overdue = ["pending", "accepted"].includes(o.status) && deadlineMs < now;
    return {
      ...o,
      buyer_username: profById.get(o.buyer_id)?.username || o.buyer_id?.slice(0, 8),
      seller_username: profById.get(o.seller_id)?.username || o.seller_id?.slice(0, 8),
      listing_title: listingById.get(o.listing_id)?.title || "Listing unavailable",
      overdue,
    };
  });

  return { orders: rows };
}

export async function getOrderDetail({ admin, orderId }) {
  const safeOrderId = assertUuid(orderId, "orderId");
  const [{ data: order }, { data: escrow }, { data: messages }, { data: dispute }, { data: notes }] =
    await Promise.all([
      admin.from("orders").select("*").eq("id", safeOrderId).maybeSingle(),
      admin.from("escrow_transactions").select("*").eq("order_id", safeOrderId).order("created_at", { ascending: true }),
      admin.from("messages").select("id,sender_id,receiver_id,content,created_at").eq("order_id", safeOrderId).order("created_at", { ascending: true }).limit(100),
      admin.from("disputes").select("*").eq("order_id", safeOrderId).maybeSingle(),
      admin.rpc("admin_query_private", { p_table: "internal_notes", p_limit: 200, p_offset: 0 }),
    ]);

  let proofSignedUrl = null;
  if (order?.proof_path) {
    const { data: signed } = await admin.storage.from("order-proof").createSignedUrl(order.proof_path, 300);
    proofSignedUrl = signed?.signedUrl || null;
  }

  return {
    order,
    escrow: escrow || [],
    messages: messages || [],
    dispute,
    proofSignedUrl,
    notes: (notes || []).filter((n) => n.target_type === "order" && n.target_id === safeOrderId),
  };
}

export async function mutateOrder({ admin, actor, body, env }) {
  const { action, reason } = body;
  const orderId = assertUuid(body.orderId, "orderId");

  const { data: order } = await admin.from("orders").select("*").eq("id", orderId).maybeSingle();
  if (!order) throw Object.assign(new Error("Order not found"), { status: 404 });

  if (action === "extend_deadline") {
    const hours = Math.min(336, Math.max(1, Number(body.hours || 24)));
    const base = order.delivery_deadline ? new Date(order.delivery_deadline).getTime() : Date.now();
    const nextDeadline = new Date(Math.max(base, Date.now()) + hours * 3600_000).toISOString();
    const { error } = await admin.from("orders").update({ delivery_deadline: nextDeadline, updated_at: new Date().toISOString() }).eq("id", orderId);
    if (error) throw new Error(error.message);
    await admin.from("notifications").insert([
      { user_id: order.buyer_id, title: "Delivery deadline extended", message: `Order #${orderId.slice(0, 8)} extended by ${hours}h.`, type: "order", link: "/dashboard/orders", read: false },
      { user_id: order.seller_id, title: "Delivery deadline extended", message: `Order #${orderId.slice(0, 8)} extended by ${hours}h.`, type: "order", link: "/seller-dashboard/orders", read: false },
    ]);
    await writeAuditLog(admin, actor, {
      module: "orders", action: "extend_deadline", targetType: "order", targetId: orderId,
      before: { delivery_deadline: order.delivery_deadline }, after: { delivery_deadline: nextDeadline }, reason: reason || `Extended ${hours}h`,
    });
    return { success: true, delivery_deadline: nextDeadline };
  }

  if (action === "refund_order") {
    if (!reason || reason.trim().length < 10) throw Object.assign(new Error("Audit reason required (10+ characters)"), { status: 400 });
    if (order.payment_method === "card") {
      const refundSvc = createRefundService({ env, supabaseAdmin: admin });
      const res = await refundSvc.processCardRefund({
        actor,
        body: { orderId, kind: "admin_refund", reason: reason.trim() },
      });
      await writeAuditLog(admin, actor, {
        module: "orders", action: "admin_card_refund", targetType: "order", targetId: orderId,
        isFinancial: true, before: { status: order.status, escrow_status: order.escrow_status },
        after: { status: "cancelled", escrow_status: "refunded", refundId: res.refundId }, reason: reason.trim(),
      });
      return res;
    }

    if (order.escrow_status !== "held") throw Object.assign(new Error("Order escrow is not held."), { status: 409 });
    const mode = order.payment_mode || "live";
    const { error: walletError } = await admin.rpc("admin_wallet_operation", {
      p_user_id: order.buyer_id,
      p_op: "credit",
      p_amount: Number(order.amount),
      p_mode: mode,
      p_actor_id: actor.userId,
      p_actor_role: actor.staffRole,
      p_reason: `Admin refund Order #${orderId.slice(0, 8)}: ${reason.trim()}`,
    });
    if (walletError) throw mapDatabaseError(walletError, "Wallet operation failed. Check the ledger before retrying.");
    await admin.from("orders").update({
      status: "cancelled", escrow_status: "refunded", cancellation_reason: reason.trim().slice(0, 500), updated_at: new Date().toISOString(),
    }).eq("id", orderId);
    await admin.from("escrow_transactions").insert({
      order_id: orderId, action: "refunded", performed_by: actor.userId, details: `Admin wallet refund: ${reason.trim().slice(0, 300)}`,
    });
    await admin.from("notifications").insert([
      { user_id: order.buyer_id, title: "Order refunded", message: `Order #${orderId.slice(0, 8)} refunded to your wallet.`, type: "order", link: "/dashboard/orders", read: false },
      { user_id: order.seller_id, title: "Order cancelled by staff", message: `Order #${orderId.slice(0, 8)} was cancelled and refunded.`, type: "order", link: "/seller-dashboard/orders", read: false },
    ]);
    await dispatchPaymentEmail({
      admin,
      userId: order.buyer_id,
      mode,
      template: "order_refunded",
      payload: { orderId, amountUsd: Number(order.amount), reason: reason.trim() },
      env,
    }).catch(() => {});
    return { success: true, orderId, refunded: true };
  }

  if (action === "add_note") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "add_internal_note",
      p_payload: { target_type: "order", target_id: orderId, author_id: actor.userId, body: String(body.note || "").trim() },
    });
    if (error) throw new Error(error.message);
    return { success: true, note: data };
  }

  throw Object.assign(new Error("Unknown order action"), { status: 400 });
}
