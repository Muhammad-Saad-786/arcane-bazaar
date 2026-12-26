// Transactional email dispatcher supporting Zoho Mail SMTP (payments@zazastore.games & support@zaza.games),
// Resend API fallback, and persistent DB email_outbox audit logging.
import nodemailer from "nodemailer";

const SUPPORT_TEMPLATES = new Set([
  "support_reply",
  "kyc_approved",
  "kyc_rejected",
  "dispute_resolved",
  "account_notice",
]);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function wrapEmailLayout({ heading, bodyHtml, ctaLabel, ctaUrl, footerNote }) {
  const safeHeading = escapeHtml(heading);
  const safeFooter = escapeHtml(
    footerNote || "Zaza Store TradeShield · Automated transactional email",
  );
  const ctaBlock =
    ctaLabel && ctaUrl
      ? `<p style="margin:24px 0 8px"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#f59e0b;color:#111114;font-weight:700;text-decoration:none;padding:10px 18px;border-radius:8px;font-size:14px">${escapeHtml(ctaLabel)}</a></p>`
      : "";

  return `<!doctype html><html><body style="margin:0;padding:24px;background:#0b0c10;font-family:Inter,Segoe UI,Arial,sans-serif;color:#f4f4f5">
  <div style="max-width:560px;margin:0 auto;background:#12141a;border:1px solid #262934;border-radius:12px;overflow:hidden">
    <div style="padding:18px 24px;border-bottom:1px solid #262934;background:#161922">
      <strong style="color:#f59e0b;font-size:16px;letter-spacing:-0.01em">Zaza Store</strong>
    </div>
    <div style="padding:24px;line-height:1.6;font-size:14px;color:#e4e4e7">
      <h2 style="margin:0 0 12px;font-size:18px;color:#ffffff">${safeHeading}</h2>
      ${bodyHtml}
      ${ctaBlock}
    </div>
    <div style="padding:14px 24px;border-top:1px solid #262934;font-size:12px;color:#71717a">
      ${safeFooter}
    </div>
  </div>
</body></html>`;
}

export function getEmailChannel(template) {
  return SUPPORT_TEMPLATES.has(template) ? "support" : "payments";
}

export function getZohoMailboxConfig(channel = "payments", env = process.env) {
  const host = String(env.ZOHO_SMTP_HOST || "smtp.zoho.com").trim();
  const port = Number(env.ZOHO_SMTP_PORT || 465);
  const secure = env.ZOHO_SMTP_SECURE != null ? env.ZOHO_SMTP_SECURE === "true" : port === 465;

  const isSupport = channel === "support";
  const user = String(
    (isSupport ? env.ZOHO_SUPPORT_USER : env.ZOHO_PAYMENTS_USER) ||
      env.ZOHO_SMTP_USER ||
      "",
  ).trim();
  const pass = String(
    (isSupport ? env.ZOHO_SUPPORT_PASS : env.ZOHO_PAYMENTS_PASS) ||
      env.ZOHO_SMTP_PASS ||
      "",
  ).trim();

  const defaultFrom = isSupport
    ? `Zaza Store Support <${user || "support@zaza.games"}>`
    : `Zaza Store Payments <${user || "payments@zazastore.games"}>`;

  const from = String(
    (isSupport ? env.EMAIL_SUPPORT_FROM : env.EMAIL_PAYMENTS_FROM) ||
      (user ? defaultFrom : env.EMAIL_FROM || defaultFrom),
  ).trim();

  return {
    configured: Boolean(host && user && pass),
    host,
    port: Number.isFinite(port) && port > 0 ? port : 465,
    secure,
    user,
    pass,
    from,
    channel,
  };
}

export function getEmailRuntimeHealth(env = process.env) {
  const paymentsZoho = getZohoMailboxConfig("payments", env);
  const supportZoho = getZohoMailboxConfig("support", env);
  const resendConfigured = Boolean(String(env.RESEND_API_KEY || "").trim());
  const provider =
    paymentsZoho.configured || supportZoho.configured
      ? "zoho_smtp"
      : resendConfigured
        ? "resend"
        : "outbox_only";
  return {
    provider,
    zohoPaymentsConfigured: paymentsZoho.configured,
    zohoSupportConfigured: supportZoho.configured,
    zohoHost: paymentsZoho.host,
    paymentsFrom: paymentsZoho.from,
    supportFrom: supportZoho.from,
    resendConfigured,
  };
}

export function renderPaymentEmail(template, payload = {}, mode = "live") {
  const modeTag = mode === "sandbox" ? "[SANDBOX] " : "";
  const amount =
    payload.amountUsd != null ? `$${Number(payload.amountUsd).toFixed(2)} USD` : "";
  const orderRef = payload.orderId ? `#${String(payload.orderId).slice(0, 8)}` : "";
  const appUrl = String(payload.appUrl || "https://zazastore.games").replace(/\/+$/, "");
  const listingTitle = payload.listingTitle ? escapeHtml(payload.listingTitle) : "your order";

  switch (template) {
    case "payment_verified":
    case "order_placed":
      return {
        subject: `${modeTag}Order confirmed & secured in escrow (${orderRef})`,
        html: wrapEmailLayout({
          heading: `Order ${orderRef} Confirmed`,
          bodyHtml: `<p>Your payment of <strong>${escapeHtml(amount)}</strong> for <strong>${listingTitle}</strong> has been verified and secured in TradeShield escrow.</p><p>Only confirm delivery after you receive and inspect your item.</p>`,
          ctaLabel: "View My Orders",
          ctaUrl: `${appUrl}/dashboard/orders`,
        }),
      };

    case "seller_new_order":
      return {
        subject: `${modeTag}New paid order received (${orderRef}) — ${amount}`,
        html: wrapEmailLayout({
          heading: `New Paid Order ${orderRef}`,
          bodyHtml: `<p>A buyer just purchased <strong>${listingTitle}</strong> for <strong>${escapeHtml(amount)}</strong>. Payment is secured in TradeShield escrow.</p><p>Please accept and deliver promptly inside your Seller Orders dashboard to earn your payout and top rating.</p>`,
          ctaLabel: "Open Seller Orders",
          ctaUrl: `${appUrl}/seller-dashboard/orders`,
        }),
      };

    case "order_delivered":
      return {
        subject: `${modeTag}Order ${orderRef} delivered — inspect & confirm`,
        html: wrapEmailLayout({
          heading: `Order ${orderRef} Marked Delivered`,
          bodyHtml: `<p>The seller has delivered <strong>${listingTitle}</strong>. Please verify everything matches the listing description inside your order page, then confirm delivery to release escrow.</p>`,
          ctaLabel: "Inspect Order",
          ctaUrl: `${appUrl}/dashboard/orders`,
        }),
      };

    case "order_completed":
      return {
        subject: `${modeTag}Order ${orderRef} completed`,
        html: wrapEmailLayout({
          heading: `Order ${orderRef} Completed`,
          bodyHtml: `<p>Order <strong>${escapeHtml(orderRef)}</strong> (${listingTitle}${amount ? ` · ${escapeHtml(amount)}` : ""}) is complete and escrow has been released.</p><p>Thank you for trading safely on Zaza Store!</p>`,
          ctaLabel: "Open Dashboard",
          ctaUrl: `${appUrl}/dashboard/orders`,
        }),
      };

    case "deposit_credited":
      return {
        subject: `${modeTag}Wallet deposit of ${amount} verified`,
        html: wrapEmailLayout({
          heading: "Wallet Deposit Credited",
          bodyHtml: `<p>Your Stripe card deposit of <strong>${escapeHtml(amount)}</strong> has been verified and credited automatically to your ${mode === "sandbox" ? "sandbox " : ""}Zaza Store Wallet.</p>`,
          ctaLabel: "Open Wallet",
          ctaUrl: `${appUrl}/dashboard/wallet`,
        }),
      };

    case "order_refunded":
      return {
        subject: `${modeTag}Refund issued for Order ${orderRef}`,
        html: wrapEmailLayout({
          heading: `Refund Issued (${orderRef})`,
          bodyHtml: `<p>A refund of <strong>${escapeHtml(amount)}</strong> for Order <strong>${escapeHtml(orderRef)}</strong> has been processed.</p><p>Reason: ${escapeHtml(payload.reason || "Order refunded")}</p>`,
          ctaLabel: "View Orders",
          ctaUrl: `${appUrl}/dashboard/orders`,
        }),
      };

    case "payout_sent":
      return {
        subject: `${modeTag}Seller payout of ${amount} sent`,
        html: wrapEmailLayout({
          heading: "Seller Payout Sent",
          bodyHtml: `<p>Your seller withdrawal of <strong>${escapeHtml(amount)}</strong> has been processed.</p>${payload.transferId ? `<p>Reference: <code>${escapeHtml(payload.transferId)}</code></p>` : ""}`,
          ctaLabel: "View Revenue",
          ctaUrl: `${appUrl}/seller-dashboard/revenue`,
        }),
      };

    case "chargeback_alert":
      return {
        subject: `${modeTag}Action required: Payment dispute on Order ${orderRef}`,
        html: wrapEmailLayout({
          heading: `Payment Dispute Alert (${orderRef})`,
          bodyHtml: `<p>A card payment dispute (${escapeHtml(payload.disputeId || "")}) was opened on Order <strong>${escapeHtml(orderRef)}</strong>. Escrow funds have been frozen pending resolution.</p>`,
          ctaLabel: "Review Order",
          ctaUrl: `${appUrl}/seller-dashboard/orders`,
        }),
      };

    case "support_reply":
      return {
        subject: `Support Reply (${payload.ticketRef || "Ticket"}) — Zaza Store`,
        html: wrapEmailLayout({
          heading: `Reply to Support Ticket ${payload.ticketRef || ""}`,
          bodyHtml: `<p style="white-space:pre-wrap">${escapeHtml(payload.reply || "")}</p>`,
          ctaLabel: "View Support Center",
          ctaUrl: `${appUrl}/dashboard/support`,
          footerNote: "Zaza Store Support · support@zaza.games",
        }),
      };

    case "kyc_approved":
      return {
        subject: "Seller verification approved — Start selling on Zaza Store",
        html: wrapEmailLayout({
          heading: "Seller Account Verified",
          bodyHtml: `<p>Congratulations! Your seller verification has been approved. You can now publish listings and receive payouts via Stripe Connect.</p>`,
          ctaLabel: "Open Seller Dashboard",
          ctaUrl: `${appUrl}/seller-dashboard`,
          footerNote: "Zaza Store Support · support@zaza.games",
        }),
      };

    case "kyc_rejected":
      return {
        subject: "Update on your Zaza Store seller application",
        html: wrapEmailLayout({
          heading: "Seller Verification Update",
          bodyHtml: `<p>Your seller application could not be approved at this time.</p><p>Notes: ${escapeHtml(payload.reason || "Please review your verification details and try again.")}</p>`,
          ctaLabel: "Review Details",
          ctaUrl: `${appUrl}/verify/seller-details`,
          footerNote: "Zaza Store Support · support@zaza.games",
        }),
      };

    case "dispute_resolved":
      return {
        subject: `TradeShield Dispute Resolved (${orderRef})`,
        html: wrapEmailLayout({
          heading: `Dispute Resolution for Order ${orderRef}`,
          bodyHtml: `<p>Our Dispute Resolution team has closed the dispute for Order <strong>${escapeHtml(orderRef)}</strong>.</p><p>Decision: <strong>${escapeHtml(payload.outcome || "Resolved")}</strong></p><p>${escapeHtml(payload.note || "")}</p>`,
          ctaLabel: "View Order",
          ctaUrl: `${appUrl}/dashboard/orders`,
          footerNote: "Zaza Store Trust & Safety · support@zaza.games",
        }),
      };

    case "test_email":
      return {
        subject: "Zaza Store Zoho Mail Connection Test",
        html: wrapEmailLayout({
          heading: "Zoho Mail SMTP Connected",
          bodyHtml: `<p>This test email confirms your Zaza Store <strong>${escapeHtml(payload.channel || "payments")}</strong> mailbox is configured and delivering properly.</p>`,
          footerNote: "Zaza Store System Health Check",
        }),
      };

    default:
      return {
        subject: `${modeTag}Zaza Store account update`,
        html: wrapEmailLayout({
          heading: "Account Update",
          bodyHtml: `<p>A new update was recorded on your Zaza Store account.</p>`,
        }),
      };
  }
}

export async function dispatchPaymentEmail({
  admin,
  userId = null,
  recipientEmail = null,
  mode = "live",
  template,
  channel = null,
  payload = {},
  env = process.env,
  fetchImpl = globalThis.fetch,
  transportFactory = null,
}) {
  const effectiveChannel = channel || getEmailChannel(template);
  let email = recipientEmail;
  let prefs = null;

  if (userId && admin) {
    try {
      const { data } = await admin
        .from("profiles")
        .select("email,notification_preferences")
        .eq("id", userId)
        .maybeSingle();
      if (!email) email = data?.email || null;
      prefs = data?.notification_preferences || null;
    } catch {
      // Ignore lookup failures
    }
  }

  if (!email) {
    return { status: "skipped", reason: "missing_recipient" };
  }

  // Respect user's saved email notification opt-out for non-critical templates
  if (prefs && prefs.all === false && !["chargeback_alert", "test_email"].includes(template)) {
    return { status: "skipped", reason: "user_opted_out" };
  }

  const { subject, html } = renderPaymentEmail(template, payload, mode);
  const zoho = getZohoMailboxConfig(effectiveChannel, env);
  const resendKey = String(env.RESEND_API_KEY || "").trim();

  let status = "queued";
  let providerId = null;
  let errorMessage = null;

  if (zoho.configured) {
    try {
      const transporter = transportFactory
        ? transportFactory(zoho)
        : nodemailer.createTransport({
            host: zoho.host,
            port: zoho.port,
            secure: zoho.secure,
            auth: { user: zoho.user, pass: zoho.pass },
            connectionTimeout: 6000,
            greetingTimeout: 6000,
            socketTimeout: 8000,
          });
      const info = await transporter.sendMail({
        from: zoho.from,
        to: email,
        replyTo: effectiveChannel === "support" ? "support@zaza.games" : "payments@zazastore.games",
        subject,
        html,
      });
      status = "sent";
      providerId = info?.messageId || "zoho_smtp_ok";
    } catch (err) {
      status = "failed";
      errorMessage = err?.message || "Zoho SMTP send failed";
    }
  } else if (resendKey && typeof fetchImpl === "function") {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: zoho.from,
          to: [email],
          subject,
          html,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const resBody = await res.json().catch(() => ({}));
      if (res.ok) {
        status = "sent";
        providerId = resBody?.id || null;
      } else {
        status = "failed";
        errorMessage = resBody?.message || `Resend HTTP ${res.status}`;
      }
    } catch (err) {
      status = "failed";
      errorMessage = err?.message || "Email provider request failed";
    }
  }

  if (admin) {
    try {
      await admin.rpc("payments_log_email", {
        p_user_id: userId,
        p_recipient_email: email,
        p_mode: mode === "sandbox" ? "sandbox" : "live",
        p_template: template,
        p_subject: subject,
        p_payload: { ...payload, channel: effectiveChannel },
        p_status: status,
        p_provider_id: providerId,
        p_error: errorMessage,
      });
    } catch {
      // Best-effort outbox logging
    }
  }

  return { status, providerId, error: errorMessage, subject, channel: effectiveChannel };
}
