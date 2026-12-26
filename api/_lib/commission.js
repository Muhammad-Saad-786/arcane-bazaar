// Shared tiered platform commission calculator matching database & seller levels.
export function calculatePlatformCommission(grossUsd, completedOrders = 0) {
  const grossCents = Math.round(Number(grossUsd) * 100);
  if (!Number.isSafeInteger(grossCents) || grossCents <= 0) {
    return { rate: 0.08, feeUsd: 0, netUsd: 0, tier: "New Seller" };
  }

  let rate = 0.08;
  let tier = "New Seller";
  if (completedOrders >= 200) {
    rate = 0.05;
    tier = "Elite";
  } else if (completedOrders >= 50) {
    rate = 0.06;
    tier = "Professional";
  } else if (completedOrders >= 10) {
    rate = 0.07;
    tier = "Experienced";
  }

  const feeCents = Math.round(grossCents * rate);
  const netCents = Math.max(0, grossCents - feeCents);

  return {
    rate,
    feeUsd: feeCents / 100,
    netUsd: netCents / 100,
    feeCents,
    netCents,
    tier,
  };
}
