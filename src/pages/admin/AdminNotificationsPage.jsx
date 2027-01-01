import { useCallback, useEffect, useState } from "react";
import {
  adminCard, AdminPageHeader, adminSecondaryBtn, DashboardMetricCard, EmptyState, ErrorState,
  LoadingSkeleton, Pagination, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { fetchDeliveryAttempts, fetchEngagementAnalytics, retryDeliveryAttempt } from "@/lib/engagement-api";
import { deliveryAttemptStatusLabels, notificationCategoryLabels, notificationChannelLabels } from "@/lib/engagement-labels";

export default function AdminNotificationsPage() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ pending: true });
  const [metrics, setMetrics] = useState(null);
  const [notice, setNotice] = useState({});

  const load = useCallback((signal) => {
    Promise.all([
      fetchDeliveryAttempts({ status, page, limit: 25 }, signal),
      fetchEngagementAnalytics(signal).catch(() => null),
    ]).then(
      ([res, eng]) => {
        if (signal?.aborted) return;
        setList({ rows: res.data, meta: res.meta });
        if (eng) setMetrics(eng);
      },
      (err) => { if (!signal?.aborted) setList({ error: err.message }); },
    );
  }, [status, page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onRetry(id) {
    setNotice({ busy: id });
    try {
      await retryDeliveryAttempt(id);
      setNotice({ message: "Delivery attempt queued for retry." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Notification Deliveries"
        subtitle="Provider acceptance is distinct from confirmed recipient receipt. Notification retries never replay financial charges or inventory mutations."
      />

      {metrics && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <DashboardMetricCard label="Queued deliveries" value={metrics.notificationDeliveriesByStatus.QUEUED ?? 0} />
          <DashboardMetricCard label="Provider accepted" value={metrics.notificationDeliveriesByStatus.PROVIDER_ACCEPTED ?? 0} tone="good" />
          <DashboardMetricCard label="Failed / unknown" value={(metrics.notificationDeliveriesByStatus.FAILED ?? 0) + (metrics.notificationDeliveriesByStatus.UNKNOWN ?? 0)} tone="warn" />
          <DashboardMetricCard label="Avg first support reply" value={metrics.avgFirstPublicReplyMinutes === null ? "N/A" : `${metrics.avgFirstPublicReplyMinutes} min`} />
        </div>
      )}

      <div className={`${adminCard} flex flex-wrap items-center gap-3`}>
        <label className="sr-only" htmlFor="deliv-status">Delivery status</label>
        <select id="deliv-status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All statuses</option>
          {Object.entries(deliveryAttemptStatusLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>

      {notice.error && <ErrorState message={notice.error} />}
      {notice.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice.message}</p>}
      {list.pending && <LoadingSkeleton rows={4} label="Loading deliveries…" />}
      {list.error && <ErrorState message={list.error} onRetry={() => load()} />}

      {!list.pending && !list.error && (
        list.rows.length === 0 ? <EmptyState message="No notification delivery attempts recorded yet." /> : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/80">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Channel / Category</th>
                  <th className="px-4 py-3">Recipient</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-xs">
                {list.rows.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3">{notificationChannelLabels[d.channel] ?? d.channel} · {notificationCategoryLabels[d.category] ?? d.category}</td>
                    <td className="px-4 py-3">{d.recipientName}</td>
                    <td className="px-4 py-3 text-slate-300">{d.subject ?? d.eventKey}</td>
                    <td className="px-4 py-3"><StatusBadge label={deliveryAttemptStatusLabels[d.status] ?? d.status} tone={d.status === "PROVIDER_ACCEPTED" ? "emerald" : ["FAILED", "UNKNOWN"].includes(d.status) ? "red" : "slate"} /></td>
                    <td className="px-4 py-3 text-right">
                      {["FAILED", "UNKNOWN", "EXPIRED"].includes(d.status) && (
                        <button type="button" disabled={notice.busy === d.id} onClick={() => onRetry(d.id)} className={adminSecondaryBtn}>Retry</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <Pagination meta={list.meta} onPage={setPage} />
    </div>
  );
}
