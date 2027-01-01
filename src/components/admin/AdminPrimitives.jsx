import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, X } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import { datePresetLabels, formatDelta } from "@/lib/admin-labels";

export const adminCard = "rounded-2xl border border-slate-800 bg-slate-900/80 p-5";
export const adminInput = "w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-brand-orange focus:outline-none";
export const adminPrimaryBtn = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-brand-orange px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50";
export const adminSecondaryBtn = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-100 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50";

export function AdminPageHeader({ title, subtitle, action }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight text-white">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-400">{subtitle}</p>}
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function DashboardMetricCard({ label, value, subtitle, delta, tone = "neutral", icon: Icon }) {
  const toneClass = {
    neutral: "text-slate-100",
    good: "text-emerald-400",
    warn: "text-amber-300",
    bad: "text-red-300",
  }[tone] ?? "text-slate-100";

  return (
    <div className={adminCard}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
        {Icon && <Icon className="h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />}
      </div>
      <p className={`mt-3 text-2xl font-bold tabular-nums ${toneClass}`}>{value}</p>
      {delta !== undefined && (
        <p className="mt-1 text-xs text-slate-400">{formatDelta(delta)}</p>
      )}
      {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
    </div>
  );
}

export function AnalyticsBarChart({ title, subtitle, rows, formatValue = (v) => String(v), emptyText = "No records in this period." }) {
  if (!rows?.length) {
    return (
      <section className={adminCard}>
        <h2 className="font-semibold text-white">{title}</h2>
        {subtitle && <p className="mt-1 text-xs text-slate-400">{subtitle}</p>}
        <div className="mt-4"><EmptyState message={emptyText} /></div>
      </section>
    );
  }
  const max = Math.max(...rows.map((r) => Math.abs(r.value ?? 0)), 1);
  return (
    <section className={adminCard} aria-label={title}>
      <h2 className="font-semibold text-white">{title}</h2>
      {subtitle && <p className="mt-1 text-xs text-slate-400">{subtitle}</p>}
      <ul className="mt-4 space-y-3">
        {rows.map((row) => {
          const val = row.value ?? 0;
          const pct = Math.min(100, Math.round((Math.abs(val) / max) * 100));
          const barColor = val < 0 ? "bg-red-500" : row.color ?? "bg-brand-orange";
          return (
            <li key={row.label}>
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="truncate text-slate-300">{row.label}</span>
                <span className={`shrink-0 font-semibold tabular-nums ${val < 0 ? "text-red-300" : "text-white"}`}>{formatValue(val)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
                <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function DateRangeFilter({ preset, from, to, onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Reporting period">
      <label className="sr-only" htmlFor="admin-date-preset">Date preset</label>
      <select
        id="admin-date-preset"
        value={preset}
        onChange={(e) => onChange({ preset: e.target.value, from, to })}
        className="min-h-10 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100"
      >
        {Object.entries(datePresetLabels).map(([key, label]) => (
          <option key={key} value={key}>{label}</option>
        ))}
      </select>
      {preset === "custom" && (
        <>
          <label className="sr-only" htmlFor="admin-date-from">Start date</label>
          <input
            id="admin-date-from"
            type="date"
            value={from}
            onChange={(e) => onChange({ preset, from: e.target.value, to })}
            className="min-h-10 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100"
          />
          <span className="text-xs text-slate-500">to</span>
          <label className="sr-only" htmlFor="admin-date-to">End date</label>
          <input
            id="admin-date-to"
            type="date"
            value={to}
            onChange={(e) => onChange({ preset, from, to: e.target.value })}
            className="min-h-10 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100"
          />
        </>
      )}
    </div>
  );
}

export function StatusBadge({ label, tone = "slate" }) {
  const styles = {
    emerald: "bg-emerald-950/70 text-emerald-300 border-emerald-800/70",
    amber: "bg-amber-950/70 text-amber-300 border-amber-800/70",
    red: "bg-red-950/70 text-red-300 border-red-800/70",
    orange: "bg-orange-950/70 text-orange-300 border-orange-800/70",
    slate: "bg-slate-800 text-slate-300 border-slate-700",
  }[tone] ?? "bg-slate-800 text-slate-300 border-slate-700";
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles}`}>{label}</span>;
}

export function Pagination({ meta, onPage }) {
  if (!meta || meta.totalPages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between gap-3 pt-2 text-sm text-slate-400">
      <span>Page {meta.page} of {meta.totalPages} ({meta.total} total)</span>
      <div className="flex gap-2">
        <button type="button" disabled={!meta.hasPrevious} onClick={() => onPage(meta.page - 1)} className={adminSecondaryBtn} aria-label="Previous page">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Prev
        </button>
        <button type="button" disabled={!meta.hasNext} onClick={() => onPage(meta.page + 1)} className={adminSecondaryBtn} aria-label="Next page">
          Next <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}

export function EmptyState({ message = "No matching records found." }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400">
      <Inbox className="mb-2 h-6 w-6 text-slate-500" aria-hidden="true" />
      <p>{message}</p>
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-900/70 bg-red-950/40 p-4 text-sm text-red-200">
      <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" /> {message}</span>
      {onRetry && <button type="button" onClick={onRetry} className={adminSecondaryBtn}>Retry</button>}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4, label = "Loading…" }) {
  return (
    <div role="status" aria-label={label} className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-800/70" />
      ))}
    </div>
  );
}

export function EntityDetailDrawer({ open, title, onClose, children }) {
  if (!open) return null;
  return (
    <Dialog open={open} label={title} onClose={onClose}>
      <div className="max-h-[80vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100">
        <div className="mb-4 flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close panel" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </Dialog>
  );
}

export function ConfirmActionDialog({ open, title, message, confirmLabel = "Confirm", busy = false, onConfirm, onCancel, children }) {
  if (!open) return null;
  return (
    <Dialog open={open} label={title} onClose={onCancel}>
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6 text-slate-100">
        <h2 className="text-lg font-bold">{title}</h2>
        {message && <p className="text-sm text-slate-300">{message}</p>}
        {children}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" disabled={busy} onClick={onCancel} className={adminSecondaryBtn}>Cancel</button>
          <button type="button" disabled={busy} onClick={onConfirm} className={adminPrimaryBtn}>{busy ? "Working…" : confirmLabel}</button>
        </div>
      </div>
    </Dialog>
  );
}
