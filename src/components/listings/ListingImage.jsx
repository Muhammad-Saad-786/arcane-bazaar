import { useState } from "react";
import { Gamepad2 } from "lucide-react";
import { coverImages } from "../../lib/catalog";

export default function ListingImage({ listing, loading = "lazy" }) {
  const [failed, setFailed] = useState([]);
  const src = coverImages(listing.images)
    .map((image) => image.url)
    .find((url) => !failed.includes(url));
  const icon = listing.game?.icon;
  if (!src && (!icon || failed.includes(icon))) {
    return <Gamepad2 size={32} className="text-text-muted" aria-hidden="true" />;
  }
  return (
    <img
      src={src || icon}
      loading={loading}
      decoding="async"
      alt=""
      onError={() => setFailed((previous) => [...previous, src || icon])}
      className={
        src
          ? "h-full w-full object-cover group-hover:scale-105 transition-transform duration-300"
          : "w-1/2 h-1/2 object-contain"
      }
    />
  );
}
