export function verifiedSeller(profile) {
  return (
    !!profile &&
    !profile.banned &&
    profile.role === "seller" &&
    profile.verified_seller === true &&
    profile.kyc_verified === true &&
    profile.kyc_provider === "persona"
  );
}

export const reasons = {
  payment: "Off-platform payment",
  phishing: "Phishing or impersonation",
  misleading: "Misleading offer or fraud",
  abuse: "Harassment or abuse",
  other: "Another safety concern",
};

// Local prompts only. Never automatically penalize someone for a keyword.
export function chatWarning(text) {
  const value = String(text || "")
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\ufeff]/g, "");
  if (
    /\b(?:otp|2fa|one[- ]time (?:pass(?:word|code)|code)|(?:login|verification|security|recovery|authenticator) codes?|seed phrase)\b/i.test(
      value,
    )
  )
    return "Never share a sign-in code or recovery phrase. A seller does not need these to verify payment.";
  if (
    /\b(?:paypal|cash\s?app|venmo|usdt|btc|crypto|wire transfer|bank transfer|pay (?:me |us )?(?:directly|outside)|friends (?:and|&) family)\b/i.test(
      value,
    )
  )
    return "Keep payment in checkout. Verify the order in your dashboard before delivering anything.";
  if (/https?:\/\/|www\.|\b(?:telegram|whatsapp|discord|t\.me\/)\b/i.test(value))
    return "Be careful with links and requests to move chat elsewhere. Keep order details here.";
  return "";
}
