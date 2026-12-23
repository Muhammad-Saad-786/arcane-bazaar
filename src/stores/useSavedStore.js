import { create } from "zustand";
import toast from "react-hot-toast";

const key = "arcane_saved_v1";
function readIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(key));
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

const useSavedStore = create((set, get) => ({
  ids: readIds(),
  toggle(id) {
    const { ids } = get();
    const saved = ids.includes(id);
    const next = saved ? ids.filter((value) => value !== id) : [id, ...ids];
    try {
      localStorage.setItem(key, JSON.stringify(next));
      set({ ids: next });
      toast.success(saved ? "Removed from saved" : "Saved on this device");
    } catch {
      toast.error("Your browser couldn't save this listing.");
    }
  },
}));

export default useSavedStore;
