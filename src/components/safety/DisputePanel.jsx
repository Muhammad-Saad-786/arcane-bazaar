import { useState } from "react";
import { useSafety, safetyRequest } from "../../lib/useSafety";
import { StatementList } from "./StatementList";

function CaseDetails({ order }) {
  const { data, error, loading, reload } = useSafety("wallet_dispute_details", {
    p_order: order.id,
  });
  const [body, setBody] = useState(""),
    [pending, setPending] = useState(false),
    [issue, setIssue] = useState("");
  async function submit(e) {
    e.preventDefault();
    if (pending || body.trim().length < 10) return;
    setPending(true);
    const result = await safetyRequest("add_dispute_statement", {
      p_order: order.id,
      p_body: body.trim(),
    });
    setPending(false);
    setIssue(result.error || "");
    if (!result.error) {
      setBody("");
      reload();
    }
  }
  return (
    <div className="space-y-4 mt-3 text-sm">
      {loading ? (
        <p role="status">Loading dispute...</p>
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          <StatementList dispute={data} />
          {data.outcome ? (
            <p>{data.summary}</p>
          ) : (
            <form onSubmit={submit}>
              <label className="block">
                Add a statement
                <textarea
                  className="safety-input"
                  rows={3}
                  minLength={10}
                  maxLength={1500}
                  required
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Explain what happened and when. Keep passwords and private details out."
                />
              </label>
              <p className="text-xs text-text-secondary my-2">
                Both parties and reviewers can read this. Each side can submit up to five
                statements. Submissions are final.
              </p>
              {issue && (
                <p className="text-rose-300 my-2" role="alert">
                  {issue}
                </p>
              )}
              <button
                className="btn-gold disabled:opacity-50 text-xs"
                disabled={pending || body.trim().length < 10}
              >
                {pending ? "Submitting..." : "Submit statement"}
              </button>
            </form>
          )}
        </>
      )}
      <button disabled={pending} onClick={reload} className="text-amber-300">
        Refresh case
      </button>
    </div>
  );
}
export default function DisputePanel({ order }) {
  const [open, setOpen] = useState(false);
  if (order.dispute_outcome)
    return (
      <div className="rounded-xl bg-white/5 p-4 text-sm break-words">
        <strong>
          Dispute resolved &middot;{" "}
          {order.dispute_outcome === "refund" ? "Buyer refunded" : "Seller paid"}
        </strong>
        <p className="mt-2 text-text-secondary whitespace-pre-wrap">
          {order.dispute_summary}
        </p>
      </div>
    );
  if (order.status !== "disputed" || !order.checkout_key) return null;
  return (
    <section className="rounded-xl border border-amber-300/20 bg-amber-300/5 p-4">
      <button
        className="text-sm font-semibold text-amber-300"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? "Hide dispute" : "View dispute and add details"}
      </button>
      {open && <CaseDetails order={order} />}
    </section>
  );
}
