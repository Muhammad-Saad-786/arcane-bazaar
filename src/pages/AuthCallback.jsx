import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import useAuthStore from "../stores/useAuthStore";
import { returnTo } from "../lib/returnTo";
import Spinner from "../components/ui/Spinner";

export default function AuthCallback() {
  const navigate = useNavigate();
  const from = returnTo(new URLSearchParams(window.location.search).get("next"));
  const { user, profile, assurance, initializing } = useAuthStore();
  const [status, setStatus] = useState("Completing sign in...");

  // Once auth initialization & 2FA assurance succeed, redirect to the intended destination.
  useEffect(() => {
    if (user && !initializing && assurance && !assurance.required && !assurance.error) {
      navigate(profile?.banned ? "/safety" : from, { replace: true });
    }
  }, [user, profile, assurance, initializing, navigate, from]);

  useEffect(() => {
    let active = true;
    let fallbackTimer;

    const verifyCallback = async () => {
      try {
        const { data } = await supabase.auth.getSession();
        if (!active) return;
        if (data.session?.user) {
          setStatus("Verifying session...");
          return;
        }
        setStatus("Finishing authentication...");
        fallbackTimer = setTimeout(async () => {
          const { data: retryData } = await supabase.auth.getSession();
          if (!active) return;
          if (!retryData.session?.user && !useAuthStore.getState().user) {
            setStatus("Sign-in link expired. Redirecting...");
            setTimeout(() => {
              if (active && !useAuthStore.getState().user) {
                navigate("/login", { replace: true });
              }
            }, 1500);
          }
        }, 4000);
      } catch (err) {
        if (!active) return;
        console.error("Auth callback error:", err);
        setStatus("Unable to complete sign in. Redirecting...");
        fallbackTimer = setTimeout(() => {
          if (active) navigate("/login", { replace: true });
        }, 2000);
      }
    };

    verifyCallback();
    return () => {
      active = false;
      clearTimeout(fallbackTimer);
    };
  }, [navigate]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-arcane-dark">
      <div className="text-center">
        <Spinner size="lg" />
        <p className="mt-4 text-text-secondary">Completing sign in...</p>
        <p className="text-xs text-text-muted mt-2">{status}</p>
      </div>
    </div>
  );
}
