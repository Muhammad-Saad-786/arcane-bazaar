import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpDown,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Download,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { exportToCsv } from "../../lib/adminApi";

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight" style={{ color: "var(--adm-text)" }}>
          {title}
        </h1>
        {subtitle && (
          <p className="text-xs mt-1" style={{ color: "var(--adm-text-2)" }}>
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({ label, value, sub, icon: Icon, tone = "neutral" }) {
  const toneColor =
    tone === "success"
      ? "var(--adm-success)"
      : tone === "danger"
        ? "var(--adm-danger)"
        : tone === "warning"
          ? "var(--adm-accent)"
          : tone === "info"
            ? "var(--adm-info)"
            : "var(--adm-text-2)";

  return (
    <div className="adm-card p-4 flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium" style={{ color: "var(--adm-text-2)" }}>
          {label}
        </span>
        {Icon && <Icon size={15} style={{ color: toneColor }} />}
      </div>
      <div className="text-xl font-semibold tabular-nums tracking-tight" style={{ color: "var(--adm-text)" }}>
        {value}
      </div>
      {sub && (
        <span className="text-[11px] tabular-nums" style={{ color: "var(--adm-text-3)" }}>
          {sub}
        </span>
      )}
    </div>
  );
}

const BADGE_TONES = {
  completed: "success",
  approved: "success",
  active: "success",
  succeeded: "success",
  paid: "success",
  released: "success",
  verified: "success",
  sent: "success",
  healthy: "success",
  won: "success",
  pending: "warning",
  processing: "warning",
  held: "warning",
  in_transit: "warning",
  queued: "warning",
  sandbox: "warning",
  medium: "warning",
  accepted: "info",
  delivered: "info",
  live: "info",
  low: "neutral",
  open: "warning",
  disputed: "danger",
  failed: "danger",
  cancelled: "neutral",
  rejected: "danger",
  suspended: "danger",
  banned: "danger",
  blocked: "danger",
  high: "danger",
  urgent: "danger",
  refunded: "info",
  removed: "danger",
  lost: "danger",
  reversed: "danger",
};

export function StatusBadge({ value, tone }) {
  const key = String(value || "").toLowerCase();
  const resolved = tone || BADGE_TONES[key] || "neutral";
  const styles = {
    success: { bg: "var(--adm-success-soft)", fg: "var(--adm-success)" },
    warning: { bg: "var(--adm-accent-soft)", fg: "var(--adm-accent)" },
    danger: { bg: "var(--adm-danger-soft)", fg: "var(--adm-danger)" },
    info: { bg: "var(--adm-info-soft)", fg: "var(--adm-info)" },
    neutral: { bg: "var(--adm-hover)", fg: "var(--adm-text-2)" },
  }[resolved];

  return (
    <span
      className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium capitalize whitespace-nowrap"
      style={{ background: styles.bg, color: styles.fg }}
    >
      {String(value || "—").replaceAll("_", " ")}
    </span>
  );
}

export function SectionCard({ title, subtitle, actions, children, className = "" }) {
  return (
    <section className={`adm-card ${className}`}>
      {(title || actions) && (
        <header
          className="px-4 py-3 flex flex-wrap items-center justify-between gap-2"
          style={{ borderBottom: "1px solid var(--adm-border)" }}
        >
          <div>
            <h2 className="text-sm font-semibold" style={{ color: "var(--adm-text)" }}>
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs mt-0.5" style={{ color: "var(--adm-text-3)" }}>
                {subtitle}
              </p>
            )}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function AdminTabs({ tabs, active, onChange }) {
  return (
    <div
      className="flex flex-wrap gap-1 mb-4 pb-2"
      style={{ borderBottom: "1px solid var(--adm-border)" }}
    >
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onChange(tab.key)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer"
            style={{
              background: isActive ? "var(--adm-accent-soft)" : "transparent",
              color: isActive ? "var(--adm-accent)" : "var(--adm-text-2)",
            }}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className="ml-1.5 opacity-75 tabular-nums">{tab.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function LoadingBlock({ label = "Loading..." }) {
  return (
    <div className="adm-card p-10 text-center text-xs" style={{ color: "var(--adm-text-3)" }}>
      {label}
    </div>
  );
}

export function ErrorBlock({ message, onRetry }) {
  return (
    <div
      role="alert"
      className="adm-card p-5 flex items-center justify-between gap-4 text-xs"
      style={{ borderColor: "var(--adm-danger)", color: "var(--adm-danger)" }}
    >
      <span>{message}</span>
      {onRetry && (
        <button type="button" className="adm-btn" onClick={onRetry}>
          <RefreshCw size={13} /> Retry
        </button>
      )}
    </div>
  );
}

export function DataTable({
  tableId,
  rows = [],
  columns = [],
  searchPlaceholder = "Search...",
  searchFields = [],
  filters = [],
  onRowClick = null,
  selectable = false,
  selectedIds = [],
  onSelectionChange = null,
  bulkActions = null,
  exportFilename = null,
  pageSize = 15,
  emptyMessage = "No matching records.",
}) {
  const [search, setSearch] = useState("");
  const [activeFilters, setActiveFilters] = useState({});
  const [sort, setSort] = useState({ key: "", dir: "desc" });
  const [page, setPage] = useState(1);
  const [showColsMenu, setShowColsMenu] = useState(false);
  const [showSavedMenu, setShowSavedMenu] = useState(false);
  const [presetName, setPresetName] = useState("");

  const storagePrefix = `arcane_admin_tbl:${tableId || "default"}`;
  const [hiddenCols, setHiddenCols] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(`${storagePrefix}:cols`) || "[]");
    } catch {
      return [];
    }
  });
  const [savedPresets, setSavedPresets] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(`${storagePrefix}:presets`) || "[]");
    } catch {
      return [];
    }
  });

  const toggleColumn = (key) => {
    setHiddenCols((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      try {
        localStorage.setItem(`${storagePrefix}:cols`, JSON.stringify(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const saveCurrentFilter = () => {
    const name = presetName.trim();
    if (!name) return;
    const next = [...savedPresets.filter((p) => p.name !== name), { name, search, activeFilters }];
    setSavedPresets(next);
    setPresetName("");
    try {
      localStorage.setItem(`${storagePrefix}:presets`, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const removePreset = (name) => {
    const next = savedPresets.filter((p) => p.name !== name);
    setSavedPresets(next);
    try {
      localStorage.setItem(`${storagePrefix}:presets`, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols.includes(c.key)),
    [columns, hiddenCols],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      for (const f of filters) {
        const val = activeFilters[f.key];
        if (!val || val === "all") continue;
        if (typeof f.match === "function") {
          if (!f.match(row, val)) return false;
        } else if (String(row[f.key] ?? "") !== val) {
          return false;
        }
      }
      if (!q) return true;
      const keys = searchFields.length ? searchFields : columns.map((c) => c.key);
      return keys.some((k) => {
        const v = typeof k === "function" ? k(row) : row[k];
        return String(v ?? "").toLowerCase().includes(q);
      });
    });
  }, [rows, search, activeFilters, filters, searchFields, columns]);

  const sorted = useMemo(() => {
    if (!sort.key) return filtered;
    const col = columns.find((c) => c.key === sort.key);
    return [...filtered].sort((a, b) => {
      const av = col?.sortValue ? col.sortValue(a) : a[sort.key];
      const bv = col?.sortValue ? col.sortValue(b) : b[sort.key];
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv), undefined, { numeric: true });
      return sort.dir === "asc" ? cmp : -cmp;
    });
  }, [filtered, sort, columns]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = sorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "desc" },
    );
  };

  const allOnPageSelected =
    selectable && pageRows.length > 0 && pageRows.every((r) => selectedIds.includes(r.id));

  const toggleAllOnPage = () => {
    if (!onSelectionChange) return;
    if (allOnPageSelected) {
      const pageSet = new Set(pageRows.map((r) => r.id));
      onSelectionChange(selectedIds.filter((id) => !pageSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...pageRows.map((r) => r.id)]);
      onSelectionChange([...merged]);
    }
  };

  return (
    <div className="adm-card overflow-hidden">
      {/* Toolbar */}
      <div
        className="p-3 flex flex-wrap items-center gap-2 justify-between"
        style={{ borderBottom: "1px solid var(--adm-border)" }}
      >
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
          <div className="relative flex-1 max-w-xs min-w-[180px]">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: "var(--adm-text-3)" }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={searchPlaceholder}
              className="adm-input w-full pl-8"
            />
          </div>
          {filters.map((f) => (
            <select
              key={f.key}
              aria-label={f.label}
              value={activeFilters[f.key] || "all"}
              onChange={(e) => {
                setActiveFilters((prev) => ({ ...prev, [f.key]: e.target.value }));
                setPage(1);
              }}
              className="adm-select"
            >
              <option value="all">{f.label}: All</option>
              {f.options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          ))}
        </div>

        <div className="flex items-center gap-1.5 relative">
          {selectable && selectedIds.length > 0 && bulkActions}

          <div className="relative">
            <button
              type="button"
              className="adm-btn"
              onClick={() => {
                setShowSavedMenu((v) => !v);
                setShowColsMenu(false);
              }}
              title="Saved filters"
            >
              <Bookmark size={14} />
              <span className="hidden sm:inline">Filters</span>
            </button>
            {showSavedMenu && (
              <div
                className="adm-card absolute right-0 mt-1.5 w-64 p-3 z-30 shadow-lg space-y-2.5"
                style={{ background: "var(--adm-surface)" }}
              >
                <p className="text-xs font-semibold">Saved filter views</p>
                <div className="flex gap-1.5">
                  <input
                    className="adm-input flex-1"
                    placeholder="Preset name"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                  />
                  <button type="button" className="adm-btn adm-btn-primary" onClick={saveCurrentFilter}>
                    Save
                  </button>
                </div>
                {savedPresets.length === 0 ? (
                  <p className="text-[11px]" style={{ color: "var(--adm-text-3)" }}>
                    No saved filters yet.
                  </p>
                ) : (
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {savedPresets.map((p) => (
                      <div key={p.name} className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          className="truncate hover:underline text-left flex-1 cursor-pointer"
                          onClick={() => {
                            setSearch(p.search || "");
                            setActiveFilters(p.activeFilters || {});
                            setPage(1);
                            setShowSavedMenu(false);
                          }}
                        >
                          {p.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => removePreset(p.name)}
                          style={{ color: "var(--adm-text-3)" }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              className="adm-btn"
              onClick={() => {
                setShowColsMenu((v) => !v);
                setShowSavedMenu(false);
              }}
              title="Customize columns"
            >
              <Columns3 size={14} />
              <span className="hidden sm:inline">Columns</span>
            </button>
            {showColsMenu && (
              <div
                className="adm-card absolute right-0 mt-1.5 w-52 p-3 z-30 shadow-lg space-y-1.5"
                style={{ background: "var(--adm-surface)" }}
              >
                <p className="text-xs font-semibold mb-1">Visible columns</p>
                {columns.map((c) => (
                  <label key={c.key} className="flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!hiddenCols.includes(c.key)}
                      onChange={() => toggleColumn(c.key)}
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {exportFilename && (
            <button
              type="button"
              className="adm-btn"
              onClick={() => exportToCsv(exportFilename, sorted, visibleColumns)}
              disabled={sorted.length === 0}
            >
              <Download size={14} />
              <span className="hidden sm:inline">CSV</span>
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="adm-table">
          <thead>
            <tr>
              {selectable && (
                <th className="w-9">
                  <input
                    type="checkbox"
                    aria-label="Select all on page"
                    checked={allOnPageSelected}
                    onChange={toggleAllOnPage}
                  />
                </th>
              )}
              {visibleColumns.map((col) => (
                <th key={col.key}>
                  {col.sortable !== false ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className="inline-flex items-center gap-1 cursor-pointer uppercase tracking-wider"
                      style={{ color: sort.key === col.key ? "var(--adm-accent)" : "inherit" }}
                    >
                      {col.label}
                      <ArrowUpDown size={11} />
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr>
                <td
                  colSpan={visibleColumns.length + (selectable ? 1 : 0)}
                  className="text-center py-10 text-xs"
                  style={{ color: "var(--adm-text-3)" }}
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              pageRows.map((row, idx) => (
                <tr
                  key={row.id || idx}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={onRowClick ? "cursor-pointer" : ""}
                >
                  {selectable && (
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.id)}
                        onChange={() => {
                          if (!onSelectionChange) return;
                          onSelectionChange(
                            selectedIds.includes(row.id)
                              ? selectedIds.filter((x) => x !== row.id)
                              : [...selectedIds, row.id],
                          );
                        }}
                      />
                    </td>
                  )}
                  {visibleColumns.map((col) => (
                    <td key={col.key} className={col.numeric ? "tabular-nums" : ""}>
                      {col.render ? col.render(row) : row[col.key] ?? "—"}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div
        className="px-4 py-2.5 flex items-center justify-between text-xs"
        style={{ borderTop: "1px solid var(--adm-border)", color: "var(--adm-text-2)" }}
      >
        <span className="tabular-nums">
          {sorted.length === 0
            ? "0 results"
            : `${(safePage - 1) * pageSize + 1}–${Math.min(safePage * pageSize, sorted.length)} of ${sorted.length}`}
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="adm-btn px-2 py-1"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <span className="tabular-nums px-1.5">
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            className="adm-btn px-2 py-1"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export function DetailDrawer({ open, title, subtitle, onClose, children, footer }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close detail panel"
        className="fixed inset-0 bg-black/50"
        onClick={onClose}
      />
      <aside
        className="relative z-10 w-full max-w-xl h-dvh flex flex-col shadow-2xl"
        style={{ background: "var(--adm-surface)", borderLeft: "1px solid var(--adm-border-strong)" }}
      >
        <header
          className="px-5 py-4 flex items-start justify-between gap-3 shrink-0"
          style={{ borderBottom: "1px solid var(--adm-border)" }}
        >
          <div className="min-w-0">
            <h2 className="text-base font-semibold truncate">{title}</h2>
            {subtitle && (
              <p className="text-xs mt-0.5 truncate" style={{ color: "var(--adm-text-2)" }}>
                {subtitle}
              </p>
            )}
          </div>
          <button type="button" className="adm-btn p-1.5" onClick={onClose}>
            <X size={15} />
          </button>
        </header>
        <div className="flex-1 overflow-y-auto p-5 space-y-5">{children}</div>
        {footer && (
          <footer
            className="px-5 py-3 flex items-center justify-end gap-2 shrink-0"
            style={{ borderTop: "1px solid var(--adm-border)" }}
          >
            {footer}
          </footer>
        )}
      </aside>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  danger = false,
  requireReason = true,
  minReasonLength = 10,
  busy = false,
  onConfirm,
  onCancel,
}) {
  const [reason, setReason] = useState("");
  if (!open) return null;

  const valid = !requireReason || reason.trim().length >= minReasonLength;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
      <div
        className="adm-card w-full max-w-md p-5 space-y-4 shadow-2xl"
        style={{ background: "var(--adm-surface)" }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">{title}</h3>
            {description && (
              <p className="text-xs mt-1 leading-relaxed" style={{ color: "var(--adm-text-2)" }}>
                {description}
              </p>
            )}
          </div>
          <button type="button" className="adm-btn p-1" onClick={onCancel}>
            <X size={14} />
          </button>
        </div>

        {requireReason && (
          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: "var(--adm-text-2)" }}>
              Documented audit reason (min {minReasonLength} characters)
            </label>
            <textarea
              rows={3}
              className="adm-textarea w-full"
              placeholder="Explain why this administrative action is being performed..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="adm-btn"
            disabled={busy}
            onClick={() => {
              setReason("");
              onCancel();
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`adm-btn ${danger ? "adm-btn-danger" : "adm-btn-primary"}`}
            disabled={busy || !valid}
            onClick={() => {
              const trimmed = reason.trim();
              setReason("");
              onConfirm(trimmed);
            }}
          >
            {busy ? "Processing..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MiniBarChart({ data = [], valueKey = "gmv", labelKey = "label", formatValue }) {
  const max = Math.max(1, ...data.map((d) => Number(d[valueKey] || 0)));
  return (
    <div className="h-44 flex items-end gap-1 pt-4">
      {data.map((d, i) => {
        const val = Number(d[valueKey] || 0);
        const pct = Math.max(2, Math.round((val / max) * 100));
        return (
          <div key={d[labelKey] || i} className="flex-1 flex flex-col items-center gap-1 min-w-0 group">
            <div className="w-full h-32 flex items-end">
              <div
                className="w-full rounded-t-sm transition-all"
                style={{
                  height: `${pct}%`,
                  background: val > 0 ? "var(--adm-accent)" : "var(--adm-border)",
                  opacity: val > 0 ? 0.85 : 0.4,
                }}
                title={`${d[labelKey]}: ${formatValue ? formatValue(val) : val}`}
              />
            </div>
            {(data.length <= 12 || i % Math.ceil(data.length / 8) === 0 || i === data.length - 1) && (
              <span className="text-[10px] truncate max-w-full tabular-nums" style={{ color: "var(--adm-text-3)" }}>
                {d[labelKey]}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function HorizontalBars({ items = [], formatValue }) {
  const max = Math.max(1, ...items.map((x) => Number(x.value || 0)));
  if (items.length === 0) {
    return (
      <p className="text-xs py-6 text-center" style={{ color: "var(--adm-text-3)" }}>
        No data in selected period.
      </p>
    );
  }
  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const pct = Math.max(3, Math.round((Number(item.value || 0) / max) * 100));
        return (
          <div key={item.name} className="space-y-1">
            <div className="flex justify-between text-xs gap-2">
              <span className="truncate font-medium">{item.name}</span>
              <span className="tabular-nums shrink-0" style={{ color: "var(--adm-text-2)" }}>
                {formatValue ? formatValue(item.value) : item.value}
              </span>
            </div>
            <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--adm-elevated)" }}>
              <div
                className="h-full rounded-full"
                style={{ width: `${pct}%`, background: "var(--adm-accent)" }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
