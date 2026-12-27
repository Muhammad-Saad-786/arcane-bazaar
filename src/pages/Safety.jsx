import Appeal from "../components/safety/Appeal";
import { Link } from "react-router-dom";
import {
  HiOutlineShieldCheck,
  HiOutlineChatAlt2,
  HiOutlineCreditCard,
  HiOutlineKey,
  HiOutlineRefresh,
  HiOutlineFlag,
  HiOutlineArrowRight,
} from "react-icons/hi";
import useAuthStore from "../stores/useAuthStore";
import { useSafety } from "../lib/useSafety";
import { reasons } from "../lib/safety";
import SEO from "../components/ui/SEO";

function MyReports() {
  const { loading, error, data, reload } = useSafety("my_safety_reports", {});
  return (
    <section className="glass-card p-5 sm:p-7">
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-display text-xl font-bold">My recent reports</h2>
        <button
          onClick={reload}
          aria-label="Refresh reports"
          className="p-2 text-amber-300 hover:bg-white/5 rounded-xl"
        >
          <HiOutlineRefresh className="size-5" />
        </button>
      </div>
      {loading ? (
        <p role="status">Loading reports...</p>
      ) : error ? (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      ) : data.length === 0 ? (
        <p className="text-sm text-text-muted">
          You have no reports yet. Reports you submit will appear here.
        </p>
      ) : (
        <ul className="divide-y divide-white/10">
          {data.map((r) => (
            <li key={r.id} className="flex items-center justify-between py-4 gap-3 text-sm">
              <div className="min-w-0">
                <p className="truncate font-semibold">{r.label}</p>
                <p className="text-xs text-text-muted mt-1">
                  #{r.id.slice(0, 8)} &middot; {reasons[r.reason]} &middot;{" "}
                  {new Date(r.created_at).toLocaleDateString()}
                </p>
              </div>
              <span
                className={
                  "shrink-0 text-xs " + (r.pending ? "text-amber-300" : "text-emerald-300")
                }
              >
                {r.pending ? "Awaiting review" : "Reviewed"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const tips = [
  [
    HiOutlineCreditCard,
    "Verify the payment",
    "Check the order in your dashboard before delivering. A screenshot or a chat message alone cannot confirm payment.",
  ],
  [
    HiOutlineChatAlt2,
    "Keep the conversation here",
    "Use marketplace chat and checkout. Be wary of discounts for direct transfers or requests to move to another app.",
  ],
  [
    HiOutlineKey,
    "Protect your sign-in",
    "Never send passwords, one-time codes or recovery phrases to prove who you are. Open your dashboard directly to check a request.",
  ],
];

export default function Safety() {
  const { user, profile, initializing } = useAuthStore();
  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 py-8 sm:py-12 space-y-8">
      <SEO
        title="Trust and safety"
        description="How to report suspicious activity, protect your account and handle an order dispute."
      />
      {profile?.banned && <Appeal key={user.id} />}
      <header
        data-surface="dark"
        className="rounded-3xl border border-white/10 bg-gradient-to-br from-[#29223a] via-[#1c1b24] to-[#19191f] p-6 sm:p-9 relative overflow-hidden"
      >
        <HiOutlineShieldCheck
          aria-hidden="true"
          className="absolute size-64 -right-6 top-0 -rotate-12 text-violet-300/10 hidden sm:block"
        />
        <div className="relative max-w-xl">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-300 uppercase tracking-widest">
            <HiOutlineShieldCheck className="size-5" />
            Trust and safety
          </div>
          <h1 className="font-display font-extrabold text-3xl sm:text-5xl mt-4">
            Trade with confidence
          </h1>
          <p className="text-sm sm:text-base text-zinc-300 leading-relaxed mt-3">
            If something feels wrong, pause before paying, delivering or confirming an
            order. Choose the next step below.
          </p>
          {profile?.role === "admin" && !profile.banned && (
            <Link className="btn-gold mt-5" to="/safety/review">
              Open review queue <HiOutlineArrowRight />
            </Link>
          )}
        </div>
      </header>
      <div className="grid sm:grid-cols-2 gap-4">
        <section className="glass-card p-6 flex flex-col items-start">
          <HiOutlineFlag className="size-6 text-amber-300" />
          <h2 className="font-display text-xl font-bold mt-4">Suspicious activity</h2>
          <p className="text-sm leading-relaxed text-text-secondary my-3 grow">
            Select Report on a listing, seller profile or received message. A report goes to
            the review team and leaves order payments unchanged.
          </p>
          <Link
            to="/dashboard/messages"
            className="inline-flex gap-2 items-center text-sm font-bold text-amber-300 py-2"
          >
            Open messages <HiOutlineArrowRight />
          </Link>
        </section>
        <section className="glass-card p-6 flex flex-col items-start">
          <HiOutlineCreditCard className="size-6 text-amber-300" />
          <h2 className="font-display text-xl font-bold mt-4">A problem with an order</h2>
          <p className="text-sm leading-relaxed text-text-secondary my-3 grow">
            Buyers can dispute an accepted or delivered wallet order before confirming it.
            Payment stays on hold while both sides can add details for review.
          </p>
          <Link
            to="/dashboard/orders"
            className="inline-flex gap-2 items-center text-sm font-bold text-amber-300 py-2"
          >
            Find my order <HiOutlineArrowRight />
          </Link>
        </section>
      </div>
      {!initializing &&
        (user ? (
          <MyReports key={user.id} />
        ) : (
          <Link
            to="/login"
            state={{ from: "/safety" }}
            className="flex gap-2 items-center text-sm text-amber-300"
          >
            Sign in to track your reports <HiOutlineArrowRight />
          </Link>
        ))}
      <section>
        <h2 className="font-display font-bold text-2xl mb-4">Before you trade</h2>
        <div className="grid sm:grid-cols-3 gap-6">
          {tips.map(([Icon, title, body]) => (
            <div key={title}>
              <Icon className="size-6 text-violet-300" />
              <h3 className="font-semibold mt-3">{title}</h3>
              <p className="text-sm mt-2 text-text-secondary leading-relaxed">{body}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
