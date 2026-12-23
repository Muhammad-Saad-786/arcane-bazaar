import { Heart } from "lucide-react";
import useSavedStore from "../../stores/useSavedStore";

export default function SaveButton({ listing, label = false }) {
  const { ids, toggle } = useSavedStore();
  const saved = ids.includes(listing.id);
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={"Save " + listing.title}
      title={saved ? "Remove from saved" : "Save on this device"}
      onClick={() => toggle(listing.id)}
      className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#141319]/90 text-sm font-medium p-2.5 hover:text-rose-300"
    >
      <Heart size={17} className={saved ? "text-rose-400 fill-current" : ""} />
      {label && (saved ? "Saved" : "Save")}
    </button>
  );
}
