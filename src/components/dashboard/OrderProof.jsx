import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";

export default function OrderProof({ order }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!order.proof_path) return;
    let active = true;
    supabase.storage
      .from("order-proof")
      .createSignedUrl(order.proof_path, 300)
      .then(({ data, error }) => {
        if (!active) return;
        setUrl(data?.signedUrl || "");
        setError(!!error);
      });
    return () => {
      active = false;
    };
  }, [order.proof_path, retry]);

  const legacy = order.payment_proof || order.delivery_proof;
  const source = order.proof_path ? url : /^https:\/\//.test(legacy) ? legacy : "";
  if (error)
    return (
      <button
        className="text-amber-300"
        onClick={() => {
          setError(false);
          setRetry((n) => n + 1);
        }}
      >
        Couldn't load proof. Retry
      </button>
    );
  if (!source) return <p role="status">Loading proof...</p>;
  return (
    <a href={source} target="_blank" rel="noopener noreferrer">
      <img
        src={source}
        referrerPolicy="no-referrer"
        onError={() => setError(true)}
        className="max-h-60 object-contain rounded-xl"
        alt="View full delivery proof"
      />
    </a>
  );
}
