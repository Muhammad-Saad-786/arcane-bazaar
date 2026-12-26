// Multi-signal server-side payment fraud detection engine.

export function scorePaymentRisk({ amountUsd, signals = {}, kind = "order" }) {
  let score = 0;
  const flags = [];
  const amount = Number(amountUsd || 0);

  const ageHours = Number(signals.account_age_hours ?? 999);
  const attempts10m = Number(signals.attempts_10m ?? 0);
  const attempts1h = Number(signals.attempts_1h ?? 0);
  const failed24h = Number(signals.failed_24h ?? 0);
  const ipAttempts1h = Number(signals.ip_attempts_1h ?? 0);
  const priorChargebacks = Number(signals.prior_chargebacks ?? 0);
  const openFraudAlerts = Number(signals.open_fraud_alerts ?? 0);
  const completedOrders = Number(signals.completed_orders ?? 0);

  // Prior Stripe chargeback history is the strongest fraud indicator.
  if (priorChargebacks >= 2) {
    score += 85;
    flags.push("repeat_chargeback_history");
  } else if (priorChargebacks === 1) {
    score += 45;
    flags.push("prior_chargeback");
  }

  if (openFraudAlerts > 0) {
    score += 35;
    flags.push("open_fraud_alert");
  }

  // Card-testing / BIN attack detection (multiple failed attempts in 24h).
  if (failed24h >= 5) {
    score += 55;
    flags.push("high_card_failure_velocity");
  } else if (failed24h >= 3) {
    score += 30;
    flags.push("elevated_card_failures");
  }

  // Burst velocity per user.
  if (attempts10m >= 6) {
    score += 40;
    flags.push("burst_checkout_velocity");
  } else if (attempts1h >= 12) {
    score += 25;
    flags.push("hourly_checkout_velocity");
  }

  // Shared IP burst velocity.
  if (ipAttempts1h >= 20) {
    score += 30;
    flags.push("high_ip_velocity");
  }

  // High-value payment on a brand-new account with zero history.
  if (ageHours < 24 && completedOrders === 0) {
    if (amount >= 500) {
      score += 40;
      flags.push("new_account_high_value");
    } else if (amount >= 200) {
      score += 20;
      flags.push("new_account_elevated_value");
    }
  }

  if (kind === "deposit" && amount >= 750 && completedOrders === 0) {
    score += 20;
    flags.push("large_first_deposit");
  }

  score = Math.min(100, Math.max(0, Math.round(score)));

  let level = "low";
  let action = "logged";
  if (score >= 80) {
    level = "blocked";
    action = "blocked";
  } else if (score >= 45) {
    level = "high";
    action = "forced_3ds";
  } else if (score >= 25) {
    level = "medium";
    action = "logged";
  }

  return {
    score,
    level,
    flags,
    action,
    blocked: level === "blocked",
    force3DS: score >= 45,
  };
}

export function extractStripeRadarRisk(paymentIntent) {
  if (!paymentIntent || typeof paymentIntent !== "object") return null;
  const charge =
    paymentIntent.latest_charge && typeof paymentIntent.latest_charge === "object"
      ? paymentIntent.latest_charge
      : paymentIntent.charges?.data?.[0];
  const outcome = charge?.outcome;
  if (!outcome) return null;

  const radarScore = Number(outcome.risk_score);
  const radarLevel = String(outcome.risk_level || "normal").toLowerCase();
  if (!["elevated", "highest"].includes(radarLevel) && !(radarScore >= 65)) {
    return null;
  }

  return {
    score: Number.isFinite(radarScore) ? Math.min(100, Math.max(0, radarScore)) : 75,
    level: radarLevel === "highest" ? "high" : "medium",
    radarLevel,
    action: radarLevel === "highest" ? "escrow_hold" : "logged",
    flags: [
      `stripe_radar_${radarLevel}`,
      ...(outcome.reason ? [`radar_${outcome.reason}`] : []),
    ],
  };
}
