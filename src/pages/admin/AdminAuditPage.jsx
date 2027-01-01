import { useCallback, useEffect, useState } from "react";
import {
  adminCard, adminInput, AdminPageHeader, EmptyState, ErrorState, LoadingSkeleton, Pagination, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { fetchAuditEvents } from "@/lib/admin-api";

export default function AdminAuditPage() {
  const [resourceType, setResourceType] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ pending: true });

  const load = useCallback((signal) => {
    fetchAuditEvents({ resourceType, q: q.trim(), page, limit: 30 }, signal).then(
      (res) => { if (!signal?.aborted) setState({ rows: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, [resourceType, q, page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Audit Log"
        subtitle="Read-only record of privileged actions. No API endpoint permits editing or deleting audit events. Secrets and tokens are never recorded."
      />

      <div className={`${adminCard} flex flex-wrap items-center gap-3`}>
        <label className="sr-only" htmlFor="audit-search">Search audit log</label>
        <input id="audit-search" type="search" placeholder="Search label or operation ID…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className={`${adminInput} max-w-sm`} />
        <label className="sr-only" htmlFor="audit-resource">Filter by resource</label>
        <select id="audit-resource" value={resourceType} onChange={(e) => { setResourceType(e.target.value); setPage(1); }} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All resources</option>
          {["STAFF", "CUSTOMER", "REPORT", "SETTINGS", "PRODUCT", "RECIPE", "CATEGORY", "STOCK", "BATCH", "ORDER", "PAYMENT", "REFUND", "COUPON", "SUBSCRIPTION", "MENU", "BOX_PLAN", "DELIVERY_ZONE", "DELIVERY_SLOT"].map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </div>

      {state.pending && <LoadingSkeleton rows={6} label="Loading audit log…" />}
      {state.error && <ErrorState message={state.error} onRetry={() => load()} />}

      {!state.pending && !state.error && (
        state.rows.length === 0 ? <EmptyState message="No audit events match your filters." /> : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/80">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Time (IST)</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Fields / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-xs">
                {state.rows.map((e) => (
                  <tr key={e.id}>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-400">{new Date(e.createdAt).toLocaleString("en-IN")}</td>
                    <td className="px-4 py-3">
                      <StatusBadge label={e.type} tone={e.outcome === "DENIED" ? "red" : "slate"} />
                    </td>
                    <td className="px-4 py-3 text-slate-200">{e.actor ? e.actor.name : e.service ?? "System"}</td>
                    <td className="px-4 py-3 text-slate-300">{e.label ?? e.resourceId}</td>
                    <td className="px-4 py-3 text-slate-400">
                      {e.fields.length > 0 && <span>[{e.fields.join(", ")}] </span>}
                      {e.reason && <span>{e.reason}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <Pagination meta={state.meta} onPage={setPage} />
    </div>
  );
}
