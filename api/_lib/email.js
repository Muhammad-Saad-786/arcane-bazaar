// Payment email notification dispatcher (Resend API + persistent DB email outbox audit fallback).

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderPaymentEmail(template, payload = {}, mode = "live") {
  const modeTag = mode === "sandbox" ? "[SANDBOX] " : "";
  const amount =
    payload.amountUsd != null ? `$${Number(payload.amountUsd).toFixed(2)} USD` : "";
  const orderRef = payload.orderId ? `#${String(payload.orderId).slice(0, 8)}` : "";

  switch (template) {
    case "payment_verified":
      return {
        subject: `${modeTag}Payment verified for Order ${orderRef}`,
        html: `<p>Your payment of <strong>${escapeHtml(amount)}</strong> for Order <strong>${escapeHtml(orderRef)}</strong> has been verified and secured in TradeShield escrow.</p><p>Confirm delivery only after inspecting your purchase.</p>`,
      };

    case "deposit_credited":
      return {
        subject: `${modeTag}Wallet deposit of ${amount} verified`,
        html: `<p>Your Stripe card deposit of <strong>${escapeHtml(amount)}</strong> has been verified and credited automatically to your ${mode === "sandbox" ? "sandbox " : ""}Arcane Wallet.</p>`,
      };

    case "order_refunded":
      return {
        subject: `${modeTag}Refund issued for Order ${orderRef}`,
        html: `<p>A refund of <strong>${escapeHtml(amount)}</strong> for Order <strong>${escapeHtml(orderRef)}</strong> has been submitted back to your original payment card.</p><p>Reason: ${escapeHtml(payload.reason || "Order refunded")}</p>`,
      };

    case "payout_sent":
      return {
        subject: `${modeTag}Seller payout of ${amount} sent`,
        html: `<p>Your seller withdrawal of <strong>${escapeHtml(amount)}</strong> has been transferred via Stripe Connect.</p><p>Transfer reference: <code>${escapeHtml(payload.transferId || "")}</code></p>`,
      };

    case "chargeback_alert":
      return {
        subject: `${modeTag}Action required: Payment dispute on Order ${orderRef}`,
        html: `<p>A card payment dispute (${escapeHtml(payload.disputeId || "")}) was opened on Order <strong>${escapeHtml(orderRef)}</strong>. Escrow funds have been frozen pending resolution.</p>`,
      };

    default:
      return {
        subject: `${modeTag}Arcane Bazaar payment update`,
        html: `<p>A payment update was recorded on your Arcane Bazaar account.</p>`,
      };
  }
}

export async function dispatchPaymentEmail({
  admin,
  userId = null,
  recipientEmail = null,
  mode = "sandbox",
  template,
  payload = {},
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  let email = recipientEmail;
  if (!email && userId && admin) {
    try {
      const { data } = await admin
        .from("profiles")
        .select("email")
        .eq("id", userId)
        .maybeSingle();
      email = data?.email || null;
    } catch {
      email = null;
    }
  }

  if (!email) {
    return { status: "skipped", reason: "missing_recipient" };
  }

  const { subject, html } = renderPaymentEmail(template, payload, mode);
  const resendKey = String(env.RESEND_API_KEY || "").trim();
  const fromAddress = String(
    env.EMAIL_FROM || "Zaza Store <payments@zazastore.games>",
  ).trim();

  let status = "queued";
  let providerId = null;
  let errorMessage = null;

  if (resendKey && typeof fetchImpl === "function") {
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
          from: fromAddress,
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
    await admin
      .rpc("payments_log_email", {
        p_user_id: userId,
        p_recipient_email: email,
        p_mode: mode,
        p_template: template,
        p_subject: subject,
        p_payload: payload,
        p_status: status,
        p_provider_id: providerId,
        p_error: errorMessage,
      })
      .catch(() => {});
  }

  return { status, providerId, error: errorMessage, subject };
}
