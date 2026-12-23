import { useEffect, useState } from "react";
import { supabase } from "./supabase";

const errors = {
  "Verification required": "Sign in again and complete authenticator verification.",
  "Open orders": "Resolve the open wallet orders before suspending this account.",
  "Account unavailable": "The account is unavailable for this action.",
  "Already reported": "You already have an open report for this item.",
  "Report limit": "You have reached the hourly report limit. Please try again later.",
  "Statement limit": "You have submitted five statements for this order.",
  "Funding review required":
    "The wallet records require a manual review. No decision was saved.",
  "Case changed": "The case has changed. Refresh and review the latest details.",
  "Review unavailable": "You do not have access to this review.",
  "Report unavailable": "This item is no longer available for reporting.",
  "Listing changed": "The listing has changed. Refresh the queue before continuing.",
  "Proof required": "Delivery proof is required for a release.",
};
export async function safetyRequest(name, args) {
  try {
    const { data, error } = await supabase.rpc(name, args);
    if (error || data == null) throw error;
    return { data };
  } catch (error) {
    return {
      error:
        errors[error?.message] ||
        (error?.code === "PGRST202"
          ? "Safety services are not enabled on this server yet."
          : "We couldn't confirm the request. Refresh to check the latest status."),
    };
  }
}
export function useSafety(name, args) {
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState(null);
  const key = JSON.stringify([name, args, revision]);
  useEffect(() => {
    let current = true;
    const [rpc, params] = JSON.parse(key);
    if (!rpc) return;
    safetyRequest(rpc, params).then((value) => {
      if (current) setResult({ key, ...value });
    });
    return () => {
      current = false;
    };
  }, [key]);
  return {
    ...(result?.key === key ? result : { loading: true }),
    reload: () => refresh((n) => n + 1),
  };
}
