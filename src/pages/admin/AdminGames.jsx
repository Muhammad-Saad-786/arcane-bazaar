import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { Gamepad2, Plus, TrendingUp } from "lucide-react";
import { adminPost, useAdminData } from "../../lib/adminApi";
import {
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

const EMPTY_GAME = {
  name: "",
  slug: "",
  icon: "",
  banner: "",
  description: "",
  is_active: true,
  sort_order: 0,
  settings: {
    trading_enabled: true,
    is_trending: false,
    commission_rate: "",
    supported_platforms: ["PC", "Mobile", "Console"],
    supported_regions: ["Global", "NA", "EU", "SEA", "MENA"],
  },
};

export default function AdminGames() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("games", {}, reloadToken);
  const [editing, setEditing] = useState(null);
  const [newCat, setNewCat] = useState({ name: "", type: "account" });
  const [busy, setBusy] = useState(false);

  const games = data?.games || [];

  async function saveGame(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("games", {
        action: editing.id ? "update_game" : "create_game",
        ...editing,
      });
      toast.success("Game saved.");
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to save game.");
    } finally {
      setBusy(false);
    }
  }

  async function addCategory() {
    if (!editing?.id || !newCat.name.trim()) return;
    setBusy(true);
    try {
      await adminPost("games", {
        action: "upsert_category",
        game_id: editing.id,
        name: newCat.name.trim(),
        type: newCat.type,
      });
      toast.success("Category added.");
      setNewCat({ name: "", type: "account" });
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to add category.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Games & Categories"
        subtitle="Manage supported titles, icons, banners, categories, regions, custom commission rates, and trading toggles."
        actions={
          <button type="button" className="adm-btn adm-btn-primary" onClick={() => setEditing(EMPTY_GAME)}>
            <Plus size={14} /> Add Game
          </button>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard label="Total Games" value={games.length} icon={Gamepad2} />
        <StatCard label="Active Games" value={games.filter((g) => g.is_active).length} tone="success" />
        <StatCard label="Trending" value={games.filter((g) => g.settings?.is_trending).length} icon={TrendingUp} tone="warning" />
        <StatCard label="Total Categories" value={(data?.categories || []).length} tone="info" />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : (
        <DataTable
          tableId="games"
          rows={games}
          exportFilename="games.csv"
          searchPlaceholder="Search game name or slug..."
          searchFields={["name", "slug"]}
          onRowClick={(g) =>
            setEditing({
              ...g,
              settings: {
                trading_enabled: g.settings?.trading_enabled ?? true,
                is_trending: Boolean(g.settings?.is_trending),
                commission_rate: g.settings?.commission_rate ?? "",
                supported_platforms: g.settings?.supported_platforms || ["PC", "Mobile"],
                supported_regions: g.settings?.supported_regions || ["Global"],
              },
            })
          }
          columns={[
            {
              key: "name",
              label: "Game",
              render: (r) => (
                <div className="flex items-center gap-2.5">
                  {r.icon ? (
                    <img src={r.icon} alt="" className="w-6 h-6 rounded object-contain" />
                  ) : (
                    <Gamepad2 size={16} />
                  )}
                  <div>
                    <p className="font-medium">{r.name}</p>
                    <p className="text-[11px]" style={{ color: "var(--adm-text-3)" }}>/{r.slug}</p>
                  </div>
                </div>
              ),
            },
            { key: "active_listings", label: "Active Offers", numeric: true },
            {
              key: "categories",
              label: "Categories",
              sortable: false,
              render: (r) => r.categories?.length || 0,
            },
            {
              key: "commission",
              label: "Commission",
              render: (r) =>
                r.settings?.commission_rate != null
                  ? `${Math.round(Number(r.settings.commission_rate) * 100)}%`
                  : "Global Tier",
            },
            {
              key: "trading",
              label: "Trading",
              render: (r) => <StatusBadge value={r.is_active && r.settings?.trading_enabled !== false ? "active" : "suspended"} />,
            },
          ]}
        />
      )}

      <DetailDrawer
        open={Boolean(editing)}
        title={editing?.id ? `Edit ${editing.name}` : "Add New Game"}
        subtitle="Configure game catalog, trading rules, and categories."
        onClose={() => setEditing(null)}
        footer={
          <button type="submit" form="admin-game-form" className="adm-btn adm-btn-primary" disabled={busy}>
            {busy ? "Saving..." : "Save Game"}
          </button>
        }
      >
        {editing && (
          <form id="admin-game-form" onSubmit={saveGame} className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Game Name *</span>
                <input
                  required
                  className="adm-input w-full"
                  value={editing.name}
                  onChange={(e) => setEditing((g) => ({ ...g, name: e.target.value }))}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Slug</span>
                <input
                  className="adm-input w-full"
                  value={editing.slug}
                  onChange={(e) => setEditing((g) => ({ ...g, slug: e.target.value }))}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Icon URL</span>
                <input
                  className="adm-input w-full"
                  value={editing.icon || ""}
                  onChange={(e) => setEditing((g) => ({ ...g, icon: e.target.value }))}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Banner URL</span>
                <input
                  className="adm-input w-full"
                  value={editing.banner || ""}
                  onChange={(e) => setEditing((g) => ({ ...g, banner: e.target.value }))}
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Game Commission Rate (optional)</span>
                <input
                  type="number"
                  step="0.005"
                  min="0"
                  max="0.5"
                  placeholder="Default"
                  className="adm-input w-full"
                  value={editing.settings?.commission_rate ?? ""}
                  onChange={(e) =>
                    setEditing((g) => ({
                      ...g,
                      settings: { ...g.settings, commission_rate: e.target.value },
                    }))
                  }
                />
              </label>
              <label className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>Sort Order</span>
                <input
                  type="number"
                  className="adm-input w-full"
                  value={editing.sort_order || 0}
                  onChange={(e) => setEditing((g) => ({ ...g, sort_order: Number(e.target.value) }))}
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span style={{ color: "var(--adm-text-2)" }}>Description</span>
              <textarea
                rows={2}
                className="adm-textarea w-full"
                value={editing.description || ""}
                onChange={(e) => setEditing((g) => ({ ...g, description: e.target.value }))}
              />
            </label>

            <div className="flex flex-wrap gap-4 p-3 rounded-lg" style={{ background: "var(--adm-elevated)" }}>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.is_active !== false}
                  onChange={(e) => setEditing((g) => ({ ...g, is_active: e.target.checked }))}
                />
                <span>Game Active</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.settings?.trading_enabled !== false}
                  onChange={(e) =>
                    setEditing((g) => ({
                      ...g,
                      settings: { ...g.settings, trading_enabled: e.target.checked },
                    }))
                  }
                />
                <span>Trading Enabled</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editing.settings?.is_trending)}
                  onChange={(e) =>
                    setEditing((g) => ({
                      ...g,
                      settings: { ...g.settings, is_trending: e.target.checked },
                    }))
                  }
                />
                <span>Trending Placement</span>
              </label>
            </div>

            {editing.id && (
              <div className="space-y-2 pt-2" style={{ borderTop: "1px solid var(--adm-border)" }}>
                <p className="font-semibold">Categories ({editing.categories?.length || 0})</p>
                <div className="flex flex-wrap gap-1.5">
                  {(editing.categories || []).map((c) => (
                    <StatusBadge key={c.id} value={`${c.name} (${c.type})`} />
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    className="adm-input flex-1"
                    placeholder="New category name"
                    value={newCat.name}
                    onChange={(e) => setNewCat((c) => ({ ...c, name: e.target.value }))}
                  />
                  <select
                    className="adm-select"
                    value={newCat.type}
                    onChange={(e) => setNewCat((c) => ({ ...c, type: e.target.value }))}
                  >
                    <option value="account">Account</option>
                    <option value="topup">Top-up</option>
                    <option value="currency">Currency</option>
                    <option value="items">Items</option>
                    <option value="boosting">Boosting</option>
                  </select>
                  <button type="button" className="adm-btn" onClick={addCategory} disabled={busy}>
                    Add
                  </button>
                </div>
              </div>
            )}
          </form>
        )}
      </DetailDrawer>
    </div>
  );
}
