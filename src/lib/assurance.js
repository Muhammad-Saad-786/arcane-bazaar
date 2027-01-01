// The server independently checks the JWT and enrolled factors on every protected action.
export function decodeJwtPayload(accessToken) {
  try {
    const part = String(accessToken || "").split(".")[1];
    if (!part) return null;
    const base64 = part.replaceAll("-", "+").replaceAll("_", "/");
    const pad = "=".repeat((4 - (base64.length % 4)) % 4);
    const json = JSON.parse(atob(base64 + pad));
    return json && typeof json === "object" ? json : null;
  } catch {
    return null;
  }
}

export function decodeJwtAal(accessToken) {
  return decodeJwtPayload(accessToken)?.aal || null;
}

export function isJwtUnexpired(accessToken, nowMs = Date.now()) {
  const exp = decodeJwtPayload(accessToken)?.exp;
  return typeof exp === "number" && exp * 1000 > nowMs;
}

export function extractVerifiedTotpFactors(user) {
  const list = Array.isArray(user?.factors) ? user.factors : [];
  return list
    .filter((f) => f && f.status === "verified" && f.factor_type === "totp")
    .map(({ id, friendly_name }) => ({ id, name: friendly_name }));
}

export function hasStoredRefreshSession(storage, key = "zaza-auth-token") {
  try {
    if (!storage || typeof storage.getItem !== "function") return false;
    const raw = storage.getItem(key);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return Boolean(
      parsed &&
        typeof parsed === "object" &&
        typeof parsed.refresh_token === "string" &&
        parsed.refresh_token.length > 0,
    );
  } catch {
    return false;
  }
}

export function resolveAuthTransition({ event, session, prevState }) {
  const user = session?.user;
  if (!user) {
    return {
      session: null,
      user: null,
      profile: null,
      assurance: null,
      initializing: false,
      shouldCheckSession: false,
    };
  }

  const sameUser = prevState?.user?.id === user.id;
  const sameToken = sameUser && prevState?.session?.access_token === session.access_token;
  const jwtAal = decodeJwtAal(session.access_token);
  const prevAssurance = prevState?.assurance;
  const prevProfile = sameUser && prevState?.profile?.id === user.id ? prevState.profile : null;

  const mfaJustVerified = event === "MFA_CHALLENGE_VERIFIED" && sameUser;
  const verifiedSameUser =
    sameUser &&
    Boolean(prevAssurance) &&
    (prevAssurance.level !== "aal2" || jwtAal === "aal2") &&
    !prevAssurance.required &&
    !prevAssurance.error &&
    (sameToken ||
      event === "TOKEN_REFRESHED" ||
      event === "USER_UPDATED" ||
      ((event === "SIGNED_IN" || event === "INITIAL_SESSION") &&
        (jwtAal === "aal2" || prevAssurance.factors?.length === 0)));

  let nextAssurance = null;
  if (mfaJustVerified) {
    const factors = prevAssurance?.factors?.length
      ? prevAssurance.factors
      : extractVerifiedTotpFactors(user);
    nextAssurance = {
      ...(prevAssurance || {}),
      factors,
      level: jwtAal || "aal2",
      required: false,
      error: false,
    };
  } else if (verifiedSameUser) {
    nextAssurance = {
      ...prevAssurance,
      level: jwtAal || prevAssurance.level,
    };
  }

  const nextProfile = nextAssurance ? prevProfile : null;
  // Keep initializing=true until both assurance AND profile are ready so ProtectedRoute
  // never flashes "Profile unavailable" immediately after 2FA verification or reload.
  const initializing = !nextAssurance || !nextProfile;
  // Avoid redundant /auth/v1/user + profile RPC churn when GoTrue re-emits the exact same
  // verified token (e.g. on browser tab focus / visibilitychange).
  const alreadySynced = Boolean(verifiedSameUser && sameToken && nextProfile);

  return {
    session,
    user,
    profile: nextProfile,
    assurance: nextAssurance,
    initializing,
    shouldCheckSession: !alreadySynced,
  };
}

export async function readAssurance(mfa) {
  const { data: level, error } = await mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  if (!["aal1", "aal2"].includes(level?.currentLevel))
    throw new Error("Session unavailable");
  const { data, error: factorError } = await mfa.listFactors();
  if (factorError) throw factorError;
  if (!Array.isArray(data?.all)) throw new Error("Factors unavailable");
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
