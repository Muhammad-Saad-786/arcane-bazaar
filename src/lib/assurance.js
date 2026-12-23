// The server independently checks the JWT and enrolled factors on every protected action.
export async function readAssurance(mfa) {
  const { data: level, error } = await mfa.getAuthenticatorAssuranceLevel();
  if (error || !["aal1", "aal2"].includes(level?.currentLevel))
    throw new Error("Session unavailable");
  const { data, error: factorError } = await mfa.listFactors();
  if (factorError || !Array.isArray(data?.all)) throw new Error("Factors unavailable");
  const enrolled = data.all.filter((f) => f.status === "verified");
  const factors = enrolled
    .filter((f) => f.factor_type === "totp")
    .map(({ id, friendly_name }) => ({ id, name: friendly_name }));
  return {
    factors,
    required: level.currentLevel !== "aal2" && enrolled.length > 0,
    level: level.currentLevel,
  };
}

export async function verifyCode(mfa, factorId, code) {
  if (!factorId || !/^\d{6}$/.test(code)) return false;
  const { data, error } = await mfa.challengeAndVerify({ factorId, code });
  return !!data && !error;
}
