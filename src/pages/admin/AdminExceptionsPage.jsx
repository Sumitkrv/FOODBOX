import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  adminCard, AdminPageHeader, EmptyState, ErrorState, LoadingSkeleton, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { fetchExceptions } from "@/lib/admin-api";
import { exceptionPriorityLabels, exceptionTypeLabels } from "@/lib/admin-labels";

const tone = (p) => (p === "high" ? "red" : p === "medium" ? "amber" : "slate");

export default function AdminExceptionsPage() {
  const [type, setType] = useState("");
  const [priority, setPriority] = useState("");
  const [state, setState] = useState({ pending: true });

  const load = useCallback((signal) => {
    fetchExceptions({ type, priority, limit: 100 }, signal).then(
      (data) => { if (!signal?.aborted) setState({ data }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, [type, priority]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  const d = state.data;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Operations Exception Queue"
        subtitle="Live exceptions aggregated from domain records. Resolve each issue through its owning service — dismissing is never substituted for resolution."
      />

      <div className={`${adminCard} flex flex-wrap items-center gap-3`}>
        <label className="sr-only" htmlFor="exc-type">Filter by type</label>
        <select id="exc-type" value={type} onChange={(e) => setType(e.target.value)} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All exception types</option>
          {Object.entries(exceptionTypeLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <label className="sr-only" htmlFor="exc-priority">Filter by priority</label>
        <select id="exc-priority" value={priority} onChange={(e) => setPriority(e.target.value)} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All priorities</option>
          {Object.entries(exceptionPriorityLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        {d && (
          <p className="ml-auto text-xs text-slate-400">
            High: {d.countsByPriority.high} · Medium: {d.countsByPriority.medium} · Low: {d.countsByPriority.low}
          </p>
        )}
      </div>

      {state.pending && <LoadingSkeleton rows={4} label="Loading exceptions…" />}
      {state.error && <ErrorState message={state.error} onRetry={() => load()} />}

      {!state.pending && !state.error && d && (
        d.items.length === 0 ? (
          <EmptyState message="No open operational exceptions match your filters." />
        ) : (
          <div className="space-y-3">
            {d.items.map((item, idx) => (
              <article key={`${item.type}-${item.reference}-${idx}`} className={`${adminCard} flex flex-wrap items-center justify-between gap-4`}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge label={exceptionPriorityLabels[item.priority]} tone={tone(item.priority)} />
                    <span className="font-semibold text-white">{exceptionTypeLabels[item.type] ?? item.type}</span>
                    <span className="font-mono text-xs text-slate-400">{item.reference}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-300">{item.summary}</p>
                  {item.at && <p className="mt-1 text-xs text-slate-500">{new Date(item.at).toLocaleString("en-IN")}</p>}
                </div>
                <Link to={item.href} className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-brand-orange hover:bg-slate-700">
                  Open record
                </Link>
              </article>
            ))}
          </div>
        )
      )}
    </div>
  );
}
