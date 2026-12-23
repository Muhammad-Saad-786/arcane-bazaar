import { Link } from "react-router-dom";
import { PackageCheck, Truck, Headphones, ShieldCheck } from "lucide-react";
import { useT } from "../../stores/useLanguageStore";
export default function TrustBanner() {
  const t = useT();
  return (
    <nav className="section-container py-6">
      <div className="border-y border-white/10 grid grid-cols-2 md:grid-cols-4 gap-4 py-5">
        {[
          [PackageCheck, "Order tracking", "/dashboard/orders"],
          [Truck, "Delivery options", "/help/article/how-to-place-order"],
          [Headphones, "Order support", "/help"],
          [ShieldCheck, "Safety center", "/safety"],
        ].map(([Icon, label, to]) => (
          <Link
            key={label}
            to={to}
            className="flex items-center gap-2 text-sm text-zinc-300 hover:text-white md:justify-center"
          >
            <Icon size={17} className="text-amber-300" />
            {t(label)}
          </Link>
        ))}
      </div>
    </nav>
  );
}
