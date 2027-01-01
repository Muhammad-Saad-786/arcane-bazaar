import { STAFF_ROLES, writeAuditLog } from "./rbac.js";
import { getStripeRuntimeConfig } from "../env.js";
import { dispatchPaymentEmail, getEmailRuntimeHealth } from "../email.js";
import { assertUuid, mapDatabaseError, safeUrlOrPath } from "../sanitize.js";

const OFF_PLATFORM_RE = /\b(whatsapp|telegram|discord|paypal|venmo|cashapp|zelle|crypto outside|pay directly|direct transfer)\b/i;

export async function getTrustSafetyModule({ admin }) {
  const [{ data: fraud }, { data: reports }, { data: restrictions }, { data: sessions }, { data: messages }, { data: settings }, { data: profiles }] =
    await Promise.all([
      admin.rpc("payments_admin_dashboard", { p_view: "fraud", p_mode: null, p_limit: 100 }),
      admin.rpc("admin_query_private", { p_table: "safety_reports", p_limit: 150, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "safety_restrictions", p_limit: 100, p_offset: 0 }),
      admin.from("payment_sessions").select("user_id,ip_hash,user_agent_hash,status,created_at").not("ip_hash", "is", null).order("created_at", { ascending: false }).limit(500),
      admin.from("messages").select("id,sender_id,receiver_id,content,order_id,created_at").order("created_at", { ascending: false }).limit(300),
      admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
      admin.from("profiles").select("id,username,email,banned"),
    ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));

  // Multi-account IP correlation (hashed IPs shared across distinct user_ids).
  const ipUsers = new Map();
  for (const s of sessions || []) {
    if (!s.ip_hash) continue;
    const set = ipUsers.get(s.ip_hash) || new Set();
    set.add(s.user_id);
    ipUsers.set(s.ip_hash, set);
  }
  const multiAccountClusters = [...ipUsers.entries()]
    .filter(([, users]) => users.size > 1)
    .map(([ipHash, users]) => ({
      ip_hash: ipHash,
      account_count: users.size,
      users: [...users].map((id) => ({ id, username: profById.get(id)?.username || id.slice(0, 8) })),
    }));

  // Off-platform payment solicitation scanner on recent chat messages.
  const offPlatformSignals = (messages || [])
    .filter((m) => OFF_PLATFORM_RE.test(m.content || ""))
    .slice(0, 40)
    .map((m) => ({
      ...m,
      sender_username: profById.get(m.sender_id)?.username || m.sender_id?.slice(0, 8),
    }));

  return {
    fraudAlerts: fraud?.alerts || [],
    reports: reports || [],
    restrictions: restrictions || [],
    multiAccountClusters,
    offPlatformSignals,
    fraudRules: settings?.fraud_rules || {},
  };
}

export async function mutateTrustSafetyModule({ admin, actor, body }) {
  if (body.action === "update_fraud_rules") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "fraud_rules", value: body.rules, updated_by: actor.userId },
    });
    if (error) throw new Error(error.message);
    await writeAuditLog(admin, actor, { module: "trust", action: "update_fraud_rules", targetType: "setting", targetId: "fraud_rules", after: data });
    return { success: true };
  }

  if (body.action === "review_fraud_alert") {
    const { data, error } = await admin.rpc("payments_review_fraud_alert", {
      p_alert_id: body.alertId,
      p_admin_id: actor.userId,
      p_decision: body.decision,
      p_note: body.note,
    });
    if (error) throw Object.assign(new Error(error.message), { status: 409 });
    await writeAuditLog(admin, actor, { module: "trust", action: "review_fraud_alert", targetType: "fraud_alert", targetId: body.alertId, after: data, reason: body.note });
    return { success: true, result: data };
  }

  throw Object.assign(new Error("Unknown trust & safety action"), { status: 400 });
}

export async function getSupportModule({ admin }) {
  const [{ data: tickets }, { data: feedback }, { data: profiles }, { data: assignments }, { data: notes }, { data: settings }] =
    await Promise.all([
      admin.from("support_tickets").select("*").order("created_at", { ascending: false }).limit(300),
      admin.from("feedback").select("*").order("created_at", { ascending: false }).limit(200),
      admin.from("profiles").select("id,username,email,role"),
      admin.rpc("admin_query_private", { p_table: "case_assignments", p_limit: 500, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "internal_notes", p_limit: 300, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
    ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  const assignById = new Map((assignments || []).filter((a) => a.case_type === "ticket").map((a) => [a.case_id, a]));

  const rows = (tickets || []).map((t) => ({
    ...t,
    username: profById.get(t.user_id)?.username || t.user_id?.slice(0, 8) || "Guest",
    email: profById.get(t.user_id)?.email || "",
    assignment: assignById.get(t.id) || {},
    notes: (notes || []).filter((n) => n.target_type === "ticket" && n.target_id === t.id),
    suggested_reply: buildSuggestedSupportReply(t),
  }));

  return {
    tickets: rows,
    feedback: (feedback || []).map((f) => ({ ...f, username: profById.get(f.user_id)?.username || "User" })),
    cannedResponses: settings?.canned_responses?.support || [],
    staffMembers: (profiles || []).filter((p) => p.role === "admin"),
  };
}

function buildSuggestedSupportReply(ticket) {
  const text = `${ticket.category || ""} ${ticket.summary || ""} ${ticket.message || ""}`.toLowerCase();
  if (text.includes("refund") || text.includes("cancel")) {
    return "Hi! We reviewed your refund inquiry. Eligible pending card orders refund directly to your payment card (5–10 business days via Stripe) and wallet orders credit immediately. Let us know your Order ID if you need further assistance.";
  }
  if (text.includes("withdraw") || text.includes("payout") || text.includes("stripe")) {
    return "Hi! Seller payouts are processed via Stripe Connect from Seller Dashboard → Revenue once onboarding is verified. If a payout is pending, our finance team reviews requests in order.";
  }
  if (text.includes("scam") || text.includes("dispute") || text.includes("password")) {
    return "Hi! Please open an official TradeShield Dispute on your order right away and keep all evidence inside Zaza Store Trade Chat. Our Trust & Safety team will freeze escrow until resolved.";
  }
  return "Hi! Thank you for contacting Zaza Store Support. Our team has reviewed your ticket and is following up right away — please share any order ID or screenshot details if needed.";
}

export async function mutateSupportModule({ admin, actor, body }) {
  const { action, ticketId } = body;

  if (action === "reply_ticket") {
    if (!ticketId || !body.reply || body.reply.trim().length < 5) {
      throw Object.assign(new Error("Reply text required (min 5 characters)."), { status: 400 });
    }
    // Live DB constraint: support_tickets.status IN ('pending','processing','completed','failed')
    const rawStatus = String(body.status || "completed").toLowerCase();
    const status =
      rawStatus === "resolved" || rawStatus === "completed"
        ? "completed"
        : rawStatus === "processing" || rawStatus === "in_progress"
          ? "processing"
          : rawStatus === "failed"
            ? "failed"
            : "pending";
    const { data: ticket, error } = await admin
      .from("support_tickets")
      .update({
        reply: body.reply.trim(),
        status,
        needs_human: status !== "completed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", assertUuid(ticketId, "ticketId"))
      .select("*")
      .single();
    if (error) throw mapDatabaseError(error, "Could not update support ticket.");

    if (ticket?.user_id) {
      const ticketRef = ticket.ticket_id || `#${ticket.id.slice(0, 8)}`;
      await admin.from("notifications").insert({
        user_id: ticket.user_id,
        title: `Support reply (${ticketRef})`,
        message: body.reply.trim().slice(0, 300),
        type: "order",
        link: "/dashboard/support",
        read: false,
      });
      await dispatchPaymentEmail({
        admin,
        userId: ticket.user_id,
        mode: "live",
        template: "support_reply",
        payload: { ticketRef, reply: body.reply.trim() },
      }).catch(() => {});
    }
    await writeAuditLog(admin, actor, { module: "support", action: "reply_ticket", targetType: "ticket", targetId: ticketId, after: { status } });
    return { success: true, ticket };
  }

  if (action === "assign_ticket") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_case_assignment",
      p_payload: {
        case_type: "ticket",
        case_id: ticketId,
        assigned_to: body.assignedTo ?? "",
        priority: body.priority || "normal",
        escalated: Boolean(body.escalated),
      },
    });
    if (error) throw new Error(error.message);
    if (body.priority) {
      await admin.from("support_tickets").update({ priority: body.priority, updated_at: new Date().toISOString() }).eq("id", ticketId);
    }
    return { success: true, assignment: data };
  }

  if (action === "add_note") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "add_internal_note",
      p_payload: { target_type: "ticket", target_id: ticketId, author_id: actor.userId, body: String(body.note || "").trim() },
    });
    if (error) throw new Error(error.message);
    return { success: true, note: data };
  }

  if (action === "reply_feedback") {
    const fbId = assertUuid(body.feedbackId, "feedbackId");
    const nextStatus = ["open", "reviewed", "resolved"].includes(body.status) ? body.status : "reviewed";
    const { error } = await admin.from("feedback").update({
      admin_response: String(body.reply || "").trim(),
      status: nextStatus,
      updated_at: new Date().toISOString(),
    }).eq("id", fbId);
    if (error) throw mapDatabaseError(error, "Could not update feedback.");
    return { success: true };
  }

  throw Object.assign(new Error("Unknown support action"), { status: 400 });
}

export async function getReviewsModule({ admin }) {
  const [{ data: reviews }, { data: profiles }, { data: orders }, { data: listings }] = await Promise.all([
    admin.from("reviews").select("*").order("created_at", { ascending: false }).limit(500),
    admin.from("profiles").select("id,username"),
    admin.from("orders").select("id,status,escrow_status,payment_method"),
    admin.from("listings").select("id,title"),
  ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  const orderById = new Map((orders || []).map((o) => [o.id, o]));
  const listingById = new Map((listings || []).map((l) => [l.id, l]));

  const pairCounts = new Map();
  for (const r of reviews || []) {
    const k = `${r.reviewer_id}:${r.seller_id}`;
    pairCounts.set(k, (pairCounts.get(k) || 0) + 1);
  }

  const rows = (reviews || []).map((r) => {
    const ord = orderById.get(r.order_id);
    const verifiedPurchase = Boolean(ord && ord.status === "completed" && ord.escrow_status === "released");
    const flags = [];
    if (!verifiedPurchase) flags.push("unverified_order");
    if ((pairCounts.get(`${r.reviewer_id}:${r.seller_id}`) || 0) >= 3) flags.push("repeat_reviewer_burst");
    return {
      ...r,
      reviewer_username: profById.get(r.reviewer_id)?.username || r.reviewer_id?.slice(0, 8),
      seller_username: profById.get(r.seller_id)?.username || r.seller_id?.slice(0, 8),
      listing_title: listingById.get(r.listing_id)?.title || "Listing",
      verified_purchase: verifiedPurchase,
      flags,
    };
  });

  const avgRating = rows.length
    ? Math.round((rows.reduce((s, r) => s + Number(r.rating || 0), 0) / rows.length) * 100) / 100
    : 0;

  return {
    reviews: rows,
    analytics: {
      total: rows.length,
      avgRating,
      flagged: rows.filter((r) => r.flags.length > 0).length,
      removed: rows.filter((r) => r.moderation_status === "removed").length,
    },
  };
}

export async function mutateReviewsModule({ admin, actor, body }) {
  const { action, reviewId, reason } = body;
  if (!reviewId) throw Object.assign(new Error("Missing reviewId"), { status: 400 });
  if (action === "remove" && (!reason || reason.trim().length < 10)) {
    throw Object.assign(new Error("Documented moderation reason required (10+ characters)"), { status: 400 });
  }
  const nextStatus = action === "remove" ? "removed" : "active";
  const { error } = await admin.from("reviews").update({
    moderation_status: nextStatus,
    moderation_note: reason ? reason.trim() : null,
    moderated_by: actor.userId,
    moderated_at: new Date().toISOString(),
  }).eq("id", reviewId);
  if (error) throw new Error(error.message);
  await writeAuditLog(admin, actor, { module: "reviews", action, targetType: "review", targetId: reviewId, after: { moderation_status: nextStatus }, reason });
  return { success: true };
}

export async function getMarketingModule({ admin }) {
  const [{ data: coupons }, { data: featured }, { data: profiles }] = await Promise.all([
    admin.rpc("admin_query_private", { p_table: "coupons", p_limit: 200, p_offset: 0 }),
    admin.from("listings").select("id,title,price,is_featured,featured_until,views,sales").eq("is_featured", true).limit(50),
    admin.from("profiles").select("id,username,loyalty_points,loyalty_tier").order("loyalty_points", { ascending: false }).limit(25),
  ]);
  return { coupons: coupons || [], featuredListings: featured || [], topLoyaltyUsers: profiles || [] };
}

export async function mutateMarketingModule({ admin, actor, body }) {
  if (body.action === "upsert_coupon") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_coupon",
      p_payload: { ...body.coupon, created_by: actor.userId },
    });
    if (error) throw mapDatabaseError(error, "Could not save coupon.");
    await writeAuditLog(admin, actor, { module: "marketing", action: "upsert_coupon", targetType: "coupon", targetId: data.id, after: data });
    return { success: true, coupon: data };
  }
  if (body.action === "delete_coupon") {
    const cid = assertUuid(body.id, "couponId");
    await admin.rpc("admin_mutate_private", { p_op: "delete_coupon", p_payload: { id: cid } });
    await writeAuditLog(admin, actor, { module: "marketing", action: "delete_coupon", targetType: "coupon", targetId: cid });
    return { success: true };
  }
  if (body.action === "adjust_loyalty") {
    const targetUid = assertUuid(body.userId, "userId");
    const delta = Math.round(Number(body.pointsDelta || 0));
    if (!delta) throw Object.assign(new Error("Non-zero points delta required"), { status: 400 });
    const { data: prof } = await admin.from("profiles").select("loyalty_points").eq("id", targetUid).single();
    const nextPts = Math.max(0, Number(prof?.loyalty_points || 0) + delta);
    const nextTier =
      nextPts >= 5000 ? "elite" : nextPts >= 2000 ? "diamond" : nextPts >= 500 ? "gold" : nextPts >= 100 ? "silver" : "bronze";
    await admin.from("profiles").update({ loyalty_points: nextPts, loyalty_tier: nextTier }).eq("id", targetUid);
    await admin.from("loyalty_ledger").insert({
      user_id: targetUid,
      points_delta: delta,
      kind: "admin_adjustment",
      reference: actor.userId,
      description: String(body.reason || "Admin loyalty points adjustment").slice(0, 300),
    });
    await writeAuditLog(admin, actor, {
      module: "marketing", action: "adjust_loyalty", targetType: "user", targetId: targetUid,
      before: { loyalty_points: prof?.loyalty_points }, after: { loyalty_points: nextPts, loyalty_tier: nextTier }, reason: body.reason,
    });
    return { success: true, loyalty_points: nextPts, loyalty_tier: nextTier };
  }
  throw Object.assign(new Error("Unknown marketing action"), { status: 400 });
}

export async function getContentModule({ admin }) {
  const [{ data: articles }, { data: kb }, { data: seo }, { data: settings }] = await Promise.all([
    admin.from("articles").select("*").order("updated_at", { ascending: false }).limit(200),
    admin.from("knowledge_base").select("*").order("updated_at", { ascending: false }).limit(200),
    admin.from("seo_content").select("*").order("updated_at", { ascending: false }).limit(100),
    admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
  ]);
  return { articles: articles || [], faqs: kb || [], seoContent: seo || [], contentSettings: settings?.content || {} };
}

export async function mutateContentModule({ admin, actor, body }) {
  if (body.action === "upsert_article") {
    const payload = {
      title: String(body.title || "").trim(),
      slug: String(body.slug || body.title || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      category: body.category || "faq",
      content: String(body.content || ""),
      author: body.author || actor.username || "Staff",
      is_published: Boolean(body.is_published),
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? admin.from("articles").update(payload).eq("id", assertUuid(body.id, "articleId")).select("*").single()
      : admin.from("articles").insert(payload).select("*").single();
    const { data, error } = await q;
    if (error) throw mapDatabaseError(error, "Could not save article.");
    await writeAuditLog(admin, actor, { module: "content", action: "upsert_article", targetType: "article", targetId: data.id, after: { title: data.title, is_published: data.is_published } });
    return { success: true, article: data };
  }
  if (body.action === "upsert_faq") {
    const payload = {
      question: String(body.question || "").trim(),
      category: body.category || "general",
      content: String(body.content || ""),
      is_active: body.is_active !== false,
      updated_at: new Date().toISOString(),
    };
    const q = body.id
      ? admin.from("knowledge_base").update(payload).eq("id", assertUuid(body.id, "faqId")).select("*").single()
      : admin.from("knowledge_base").insert(payload).select("*").single();
    const { data, error } = await q;
    if (error) throw mapDatabaseError(error, "Could not save FAQ.");
    await writeAuditLog(admin, actor, { module: "content", action: "upsert_faq", targetType: "faq", targetId: data.id });
    return { success: true, faq: data };
  }
  if (body.action === "update_content_settings") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "content", value: body.settings, updated_by: actor.userId },
    });
    if (error) throw new Error(error.message);
    await writeAuditLog(admin, actor, { module: "content", action: "update_content_settings", targetType: "setting", targetId: "content", after: data });
    return { success: true };
  }
  throw Object.assign(new Error("Unknown content action"), { status: 400 });
}

export async function getInternationalModule({ admin }) {
  const { data: settings } = await admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 });
  return { international: settings?.international || {} };
}

export async function mutateInternationalModule({ admin, actor, body }) {
  if (body.action === "update_international") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "international", value: body.settings, updated_by: actor.userId },
    });
    if (error) throw new Error(error.message);
    await writeAuditLog(admin, actor, { module: "international", action: "update_international", targetType: "setting", targetId: "international", after: data });
    return { success: true };
  }
  throw Object.assign(new Error("Unknown international action"), { status: 400 });
}

export async function getNotificationsModule({ admin }) {
  const [{ data: broadcasts }, { data: emails }, { data: settings }] = await Promise.all([
    admin.rpc("admin_query_private", { p_table: "broadcast_logs", p_limit: 50, p_offset: 0 }),
    admin.rpc("payments_admin_dashboard", { p_view: "emails", p_mode: null, p_limit: 50 }),
    admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
  ]);
  return {
    broadcasts: broadcasts || [],
    emailLog: emails?.emails || [],
    notificationSettings: settings?.notifications || {},
  };
}

export async function mutateNotificationsModule({ admin, actor, body }) {
  if (body.action === "send_notification") {
    const { audience, targetUserId, title, message, notifType = "order", link = "/dashboard/notifications" } = body;
    if (!title || !message) throw Object.assign(new Error("Title and message required"), { status: 400 });
    const safeType = notifType === "security" ? "security" : "order";
    const safeLink = safeUrlOrPath(link, "/dashboard/notifications");

    let recipientIds;
    if (audience === "individual") {
      recipientIds = [assertUuid(targetUserId, "targetUserId")];
    } else {
      let query = admin.from("profiles").select("id,role,verified_seller").eq("banned", false).limit(1000);
      if (audience === "sellers") query = query.eq("verified_seller", true);
      else if (audience === "buyers") query = query.eq("verified_seller", false);
      const { data: users, error: usersErr } = await query;
      if (usersErr) throw mapDatabaseError(usersErr, "Could not resolve audience.");
      recipientIds = (users || []).map((u) => u.id);
    }

    // Insert real live notifications in batches of 100 so Realtime delivers them immediately!
    for (let i = 0; i < recipientIds.length; i += 100) {
      const batch = recipientIds.slice(i, i + 100).map((uid) => ({
        user_id: uid,
        title: String(title).trim().slice(0, 200),
        message: String(message).trim().slice(0, 1000),
        type: safeType,
        link: safeLink,
        read: false,
      }));
      const { error: insErr } = await admin.from("notifications").insert(batch);
      if (insErr) throw mapDatabaseError(insErr, "Could not insert notifications.");
    }

    await admin.rpc("admin_mutate_private", {
      p_op: "log_broadcast",
      p_payload: {
        audience,
        target_user_id: audience === "individual" ? recipientIds[0] : "",
        title,
        message,
        notif_type: safeType,
        link: safeLink,
        recipients_count: recipientIds.length,
        sent_by: actor.userId,
      },
    });
    await writeAuditLog(admin, actor, {
      module: "notifications", action: "send_broadcast", targetType: "notification",
      targetId: audience, after: { title, recipients_count: recipientIds.length },
    });
    return { success: true, recipientsCount: recipientIds.length };
  }

  if (body.action === "update_notification_settings") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "notifications", value: body.settings, updated_by: actor.userId },
    });
    if (error) throw new Error(error.message);
    return { success: true, settings: data };
  }

  throw Object.assign(new Error("Unknown notifications action"), { status: 400 });
}

export async function getStaffModule({ admin }) {
  const [{ data: staffRoles }, { data: profiles }, { data: approvals }] = await Promise.all([
    admin.rpc("admin_query_private", { p_table: "staff_roles", p_limit: 200, p_offset: 0 }),
    admin.from("profiles").select("id,username,email,role,banned,last_seen,created_at").order("created_at", { ascending: false }).limit(500),
    admin.rpc("admin_query_private", { p_table: "approval_requests", p_limit: 100, p_offset: 0 }),
  ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  const roleMap = new Map((staffRoles || []).map((s) => [s.user_id, s]));

  // Include both explicit staff_roles rows and legacy profiles.role === 'admin'
  const staffIds = new Set([...roleMap.keys(), ...(profiles || []).filter((p) => p.role === "admin").map((p) => p.id)]);
  const members = [...staffIds].map((uid) => {
    const p = profById.get(uid) || {};
    const s = roleMap.get(uid);
    return {
      user_id: uid,
      username: p.username || uid.slice(0, 8),
      email: p.email || "",
      profile_role: p.role || "buyer",
      staff_role: s?.staff_role || "super_admin",
      active: s ? s.active : true,
      notes: s?.notes || "",
      last_seen: p.last_seen,
    };
  });

  return {
    rolesCatalog: Object.entries(STAFF_ROLES).map(([key, def]) => ({ key, ...def })),
    staffMembers: members,
    approvals: (approvals || []).map((a) => ({
      ...a,
      requester_username: profById.get(a.requested_by)?.username || a.requested_by?.slice(0, 8),
      approver_username: a.approved_by ? profById.get(a.approved_by)?.username : null,
      target_username: a.target_user_id ? profById.get(a.target_user_id)?.username : null,
    })),
  };
}

export async function mutateStaffModule({ admin, actor, body }) {
  if (body.action === "assign_staff_role") {
    const staffUid = assertUuid(body.userId, "userId");
    if (!STAFF_ROLES[body.staffRole]) {
      throw Object.assign(new Error("Valid staff role required"), { status: 400 });
    }
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_staff_role",
      p_payload: {
        user_id: staffUid,
        staff_role: body.staffRole,
        active: body.active !== false,
        assigned_by: actor.userId,
        notes: body.notes || "",
      },
    });
    if (error) throw mapDatabaseError(error, "Could not assign staff role.");
    if (body.active !== false) {
      await admin.from("profiles").update({ role: "admin" }).eq("id", staffUid);
    }
    await writeAuditLog(admin, actor, {
      module: "staff", action: "assign_staff_role", targetType: "staff", targetId: staffUid,
      after: data, reason: body.notes || `Assigned ${body.staffRole}`,
    });
    return { success: true, staff: data };
  }

  if (body.action === "decide_approval") {
    const decision = body.decision === "approved" ? "approved" : "rejected";
    if (!body.approvalId || !body.note || body.note.trim().length < 10) {
      throw Object.assign(new Error("Decision note (10+ chars) required"), { status: 400 });
    }
    const { data: decided, error } = await admin.rpc("admin_mutate_private", {
      p_op: "decide_approval_request",
      p_payload: { id: body.approvalId, status: decision, approved_by: actor.userId, decision_note: body.note.trim() },
    });
    if (error) throw Object.assign(new Error(error.message), { status: 409 });

    // Apply the approved adjustment and surface any ledger failure.
    if (decision === "approved" && decided.action_type === "wallet_adjustment") {
      const p = decided.payload || {};
      const { error: walletError } = await admin.rpc("admin_wallet_operation", {
        p_user_id: p.userId || decided.target_user_id,
        p_op: p.op || "credit",
        p_amount: Number(p.amount || decided.amount_usd),
        p_mode: p.mode || decided.payment_mode || "live",
        p_actor_id: actor.userId,
        p_actor_role: actor.staffRole,
        p_reason: `Dual-control approved #${decided.id.slice(0, 8)}: ${body.note.trim()}`,
      });
      if (walletError) throw mapDatabaseError(walletError, "Wallet operation failed. Check the ledger before retrying.");
    }
    await writeAuditLog(admin, actor, {
      module: "staff", action: `approval_${decision}`, targetType: "approval",
      targetId: body.approvalId, isFinancial: true, after: decided, reason: body.note.trim(),
    });
    return { success: true, approval: decided };
  }

  throw Object.assign(new Error("Unknown staff action"), { status: 400 });
}

export async function getSystemAuditModule({ admin, env }) {
  const [{ data: auditLogs }, { data: webhooks }, { data: emails }, { data: settings }, { data: profiles }] =
    await Promise.all([
      admin.rpc("admin_query_private", { p_table: "audit_logs", p_limit: 200, p_offset: 0 }),
      admin.rpc("admin_query_private", { p_table: "webhook_events", p_limit: 50, p_offset: 0 }),
      admin.rpc("payments_admin_dashboard", { p_view: "emails", p_mode: null, p_limit: 50 }),
      admin.rpc("admin_query_private", { p_table: "platform_settings", p_limit: 20, p_offset: 0 }),
      admin.from("profiles").select("id,username"),
    ]);

  const profById = new Map((profiles || []).map((p) => [p.id, p]));
  let stripeConfig = { configured: false, mode: null };
  try {
    stripeConfig = getStripeRuntimeConfig(env);
  } catch {
    // Keep safe defaults
  }

  const emailHealth = getEmailRuntimeHealth(env);

  return {
    auditLogs: (auditLogs || []).map((l) => ({
      ...l,
      actor_username: profById.get(l.actor_id)?.username || l.actor_id?.slice(0, 8),
    })),
    health: {
      database: "healthy",
      stripeConfigured: Boolean(stripeConfig.configured),
      stripeMode: stripeConfig.mode || "unconfigured",
      webhookSecretConfigured: Boolean(stripeConfig.webhookSecret),
      emailProvider: emailHealth.provider,
      zohoPaymentsConfigured: emailHealth.zohoPaymentsConfigured,
      zohoSupportConfigured: emailHealth.zohoSupportConfigured,
      zohoHost: emailHealth.zohoHost,
      paymentsFrom: emailHealth.paymentsFrom,
      supportFrom: emailHealth.supportFrom,
      resendConfigured: emailHealth.resendConfigured,
      failedWebhooks: (webhooks || []).filter((w) => w.status === "failed").length,
      failedEmails: (emails?.emails || []).filter((e) => e.status === "failed").length,
      serverTime: new Date().toISOString(),
    },
    webhooks: webhooks || [],
    systemSettings: settings?.system || { maintenance_mode: false, feature_flags: {} },
  };
}

export async function mutateSystemAuditModule({ admin, actor, body, env = process.env }) {
  if (body.action === "send_test_email") {
    const channel = body.channel === "support" ? "support" : "payments";
    const recipient = String(body.recipientEmail || actor.email || "").trim();
    if (!recipient || !recipient.includes("@")) {
      throw Object.assign(new Error("Valid recipient email required."), { status: 400 });
    }
    const res = await dispatchPaymentEmail({
      admin,
      userId: actor.userId,
      recipientEmail: recipient,
      mode: "live",
      template: "test_email",
      channel,
      payload: { channel },
      env,
    });
    await writeAuditLog(admin, actor, {
      module: "system",
      action: "send_test_email",
      targetType: "email",
      targetId: channel,
      after: { status: res.status, recipient, error: res.error },
      reason: `Test Zoho Mail (${channel}) to ${recipient}`,
    });
    if (res.status === "failed") {
      throw Object.assign(new Error(res.error || "SMTP delivery failed."), { status: 502 });
    }
    return { success: true, result: res };
  }

  if (body.action === "update_system_settings") {
    const { data, error } = await admin.rpc("admin_mutate_private", {
      p_op: "upsert_setting",
      p_payload: { setting_key: "system", value: body.settings, updated_by: actor.userId },
    });
    if (error) throw mapDatabaseError(error, "Could not update system settings.");
    await writeAuditLog(admin, actor, {
      module: "system", action: "update_system_settings", targetType: "setting",
      targetId: "system", after: data, reason: body.reason || "Updated system settings",
    });
    return { success: true };
  }
  throw Object.assign(new Error("Unknown system action"), { status: 400 });
}
