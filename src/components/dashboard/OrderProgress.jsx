const steps = ["pending", "accepted", "delivered", "completed"];
const labels = ["Placed", "Accepted", "Delivered", "Complete"];

export default function OrderProgress({ order }) {
  const progress = steps.indexOf(order.status);
  if (order.status === "disputed")
    return (
      <p className="text-sm text-amber-300">
        {order.escrow_hold_reason === "stripe_chargeback"
          ? "Stripe payment dispute hold active. Escrow release is frozen."
          : "Dispute open. Payment release is paused."}
      </p>
    );
  if (order.status === "cancelled")
    return (
      <p className="text-sm text-text-secondary">
        Cancelled {order.cancellation_reason && " · " + order.cancellation_reason}
      </p>
    );
  if (progress < 0) return null;
  return (
    <div>
      <ol
        className="flex gap-1.5 sm:gap-3 text-[10px] sm:text-xs"
        aria-label="Order progress"
      >
        {steps.map((step, i) => (
          <li
            key={step}
            className="flex-1"
            aria-current={i === progress ? "step" : undefined}
          >
            <div
              className={
                "h-1 rounded-full mb-2 " +
                (i < progress || progress === 3
                  ? "bg-emerald-400"
                  : i === progress
                    ? "bg-amber-400"
                    : "bg-white/10")
              }
            />
            <span className={i <= progress ? "text-white" : "text-text-muted"}>
              {labels[i]}
            </span>
          </li>
        ))}
      </ol>
      {!order.checkout_key && progress < 3 && (
        <p className="mt-3 text-sm text-amber-300">
          Earlier order. Contact support for a payment review before delivery.
        </p>
      )}
    </div>
  );
}
