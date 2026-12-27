import { useT } from "../../stores/useLanguageStore";
import { Link } from "react-router-dom";
import { ArrowRight, Coins, Gem, Swords, TrendingUp, UserRound } from "lucide-react";

const shortcuts = [
  ["account", "Accounts", UserRound],
  ["topup", "Top-ups", Gem],
  ["currency", "Currency", Coins],
  ["boosting", "Boosting", TrendingUp],
  ["items", "Items", Swords],
];

export default function HeroSection() {
  const t = useT();
  return (
    <section className="section-container pt-4 sm:pt-6">
      <div
        dir="ltr"
        data-surface="dark"
        className="relative isolate overflow-hidden rounded-3xl border border-white/10 bg-[#19142b]"
      >
        <img
          src="/Lunox-trail.jpg"
          fetchPriority="high"
          alt=""
          className="absolute inset-y-0 right-0 -z-20 w-[78%] md:w-[58%] h-full object-cover object-[50%_34%]"
        />
        <div className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,#19142b_5%,#19142be6_40%,#19142b70_90%),linear-gradient(0deg,#19142b_0%,transparent_74%)] md:bg-[linear-gradient(90deg,#19142b_5%,#19142b_42%,transparent_74%),linear-gradient(0deg,#140e2970,transparent)]" />
        <div dir="auto" className="p-6 pt-12 md:max-w-[63%] sm:p-10 lg:p-14">
          <p className="flex items-center gap-2 text-[10px] sm:text-xs font-bold tracking-[.19em] uppercase text-amber-300">
            <span className="h-px w-6 bg-amber-300" /> {t("Gaming marketplace")}
          </p>
          <h1 className="mt-5 text-[clamp(2.2rem,5vw,4.7rem)] font-display font-extrabold tracking-tight leading-[1.02]">
            {t("Your game.")}
            <br />
            <span className="text-arcane-gold-light">{t("Your next upgrade.")}</span>
          </h1>
          <p className="my-6 max-w-[30rem] text-sm sm:text-base text-zinc-200 leading-relaxed">
            {t(
              "Compare accounts, top-ups, items and boosting services from independent sellers.",
            )}
          </p>
          <div className="flex gap-3 sm:gap-6 flex-wrap items-center">
            <Link to="/marketplace" className="btn-gold text-xs sm:text-sm">
              {t("Explore marketplace")} <ArrowRight size={17} />
            </Link>
            <Link
              to="/become-seller"
              className="text-xs sm:text-sm font-semibold hover:text-amber-300"
            >
              {t("Start selling")}
            </Link>
          </div>
        </div>
      </div>
      <nav aria-label="Browse by category" className="mt-4 grid grid-cols-5 gap-1 sm:gap-3">
        {shortcuts.map(([type, name, Icon]) => (
          <Link
            key={type}
            to={"/marketplace?type=" + type}
            className="flex flex-col sm:flex-row items-center justify-center gap-2 min-w-0 [overflow-wrap:anywhere] text-center py-3 rounded-xl bg-arcane-surface border border-white/5 hover:border-amber-400/60 hover:bg-arcane-elevated transition-colors text-[10px] min-[380px]:text-xs md:text-sm font-semibold"
          >
            <Icon size={19} className="text-arcane-gold-light" />
            {t(name)}
          </Link>
        ))}
      </nav>
    </section>
  );
}
