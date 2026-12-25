import { Link } from "react-router-dom";

export default function Logo({ size = "md" }) {
  const sizes = {
    sm: "h-8",
    md: "h-10",
    lg: "h-12",
    xl: "h-16",
  };

  const textSizes = {
    sm: "text-lg",
    md: "text-xl",
    lg: "text-2xl",
    xl: "text-3xl",
  };

  return (
    <Link to="/" className="flex items-center gap-2.5 flex-shrink-0 group">
      <img
        src="/logos/zaza-logomark.png"
        alt="Zaza Store"
        width="160"
        height="160"
        className={`${sizes[size]} w-auto object-contain shrink-0`}
      />
      <span
        className={`${textSizes[size]} font-display font-extrabold text-white leading-none tracking-tight whitespace-nowrap`}
      >
        Zaza Store
      </span>
    </Link>
  );
}
