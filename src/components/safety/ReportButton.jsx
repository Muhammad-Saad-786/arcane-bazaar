import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { HiOutlineFlag, HiOutlineX, HiOutlineCheckCircle } from "react-icons/hi";
import useAuthStore from "../../stores/useAuthStore";
import { reasons } from "../../lib/safety";
import { safetyRequest } from "../../lib/useSafety";

export default function ReportButton({ kind, target, owner, label }) {
  const user = useAuthStore((s) => s.user);
  const location = useLocation(),
    navigate = useNavigate();
  const dialog = useRef(null);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [error, setError] = useState("");
  if (!target || (user && user.id === owner)) return null;
  function open() {
    if (!user)
      return navigate("/login", { state: { from: location.pathname + location.search } });
    dialog.current.showModal();
  }
  async function submit(e) {
    e.preventDefault();
    if (pending || !reason || details.trim().length < 10) return;
    setPending(true);
    setError("");
    const result = await safetyRequest("report_safety_issue", {
      p_kind: kind,
      p_target: String(target),
      p_reason: reason,
      p_details: details.trim(),
    });
    setPending(false);
    if (result.error) setError(result.error);
    else {
      setReceipt(result.data);
      setDetails("");
    }
  }
  return (
    <>
      <button
        type="button"
        onClick={open}
        className="inline-flex items-center gap-1.5 py-2 text-xs font-medium text-text-secondary hover:text-amber-300 cursor-pointer"
      >
        <HiOutlineFlag className="size-4" />
        Report {kind}
      </button>
      <dialog
        ref={dialog}
        aria-label={"Report " + kind}
        onCancel={(e) => {
          if (pending) e.preventDefault();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-white/10 bg-arcane-surface p-5 sm:p-6 text-left text-white backdrop:bg-black/75 backdrop:backdrop-blur-sm"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display font-bold text-xl">
            {receipt ? "Report received" : "Report " + kind}
          </h2>
          <button
            type="button"
            aria-label="Close report"
            disabled={pending}
            onClick={() => dialog.current.close()}
            className="p-2 rounded-lg hover:bg-white/10"
          >
            <HiOutlineX className="size-5" />
          </button>
        </div>
        {receipt ? (
          <div role="status" className="space-y-4 mt-4 text-sm">
            <HiOutlineCheckCircle className="size-10 text-emerald-400" />
            <p>
              Report #{receipt.slice(0, 8)} is waiting for review. Reporting does not pause
              an order.
            </p>
            <Link className="text-amber-300 inline-block" to="/safety">
              Track my reports &rarr;
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-2 space-y-4 text-sm font-normal">
            <p className="text-text-secondary break-words line-clamp-2">{label}</p>
            <p className="text-xs leading-5 bg-black/20 p-3 rounded-xl">
              Only the review team receives this report
              {kind === "message" ? " and a copy of this message" : ""}. For a payment
              issue,{" "}
              <Link to="/dashboard/orders" className="text-amber-300 underline">
                open a dispute in Orders
              </Link>{" "}
              before confirming delivery.
            </p>
            <label className="block">
              What happened?
              <select
                className="safety-input"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              >
                <option value="" disabled>
                  Choose a reason
                </option>
                {Object.entries(reasons).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Details
              <textarea
                required
                minLength={10}
                maxLength={1500}
                rows={4}
                placeholder="Describe what happened. Leave out passwords, codes and personal details."
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                className="safety-input"
              />
              <span className="text-xs text-text-muted">
                At least 10 characters &middot; {details.length}/1500
              </span>
            </label>
            {error && (
              <p role="alert" className="text-rose-300">
                {error}
              </p>
            )}
            <button
              className="btn-gold w-full justify-center disabled:opacity-50"
              disabled={pending || !reason || details.trim().length < 10}
            >
              {pending ? "Sending..." : "Submit report"}
            </button>
          </form>
        )}
      </dialog>
    </>
  );
}
