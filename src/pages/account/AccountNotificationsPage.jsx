import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import { accountCard, AccountPageHeader, EmptyState, ErrorState, LoadingSkeleton } from "@/components/account/AccountLayout";
import { fetchNotifications, markAllNotificationsRead, markNotificationRead } from "@/lib/engagement-api";
import { notificationCategoryLabels } from "@/lib/engagement-labels";

export default function AccountNotificationsPage() {
  const [category, setCategory] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ pending: true });

  const load = useCallback((signal) => {
    fetchNotifications({ category, unreadOnly: unreadOnly ? "true" : "", page, limit: 20 }, signal).then(
      (res) => { if (!signal?.aborted) setState({ rows: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, [category, unreadOnly, page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onMarkOne(id) {
    await markNotificationRead(id);
    load();
  }

  async function onMarkAll() {
    await markAllNotificationsRead(new Date().toISOString());
    load();
  }

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title="Notifications"
        subtitle="Persistent inbox backed by real order, payment, subscription, and support events."
        action={
          <button type="button" onClick={onMarkAll} className="btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs">
            <CheckCheck className="h-4 w-4" aria-hidden="true" /> Mark all read
          </button>
        }
      />

      <div className={`${accountCard} flex flex-wrap items-center gap-3 py-3`}>
        <label className="sr-only" htmlFor="notif-cat">Filter by category</label>
        <select id="notif-cat" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className="rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700">
          <option value="">All categories</option>
          {Object.entries(notificationCategoryLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }} />
          Unread only
        </label>
      </div>

      {state.pending && <LoadingSkeleton lines={4} label="Loading notifications…" />}
      {state.error && <ErrorState message={state.error} onRetry={() => load()} />}

      {!state.pending && !state.error && (
        state.rows.length === 0 ? (
          <EmptyState icon={Bell} title="No notifications yet" description="Updates from orders, support replies, and security events appear here." />
        ) : (
          <div className="space-y-3">
            {state.rows.map((n) => (
              <article key={n.id} className={`${accountCard} ${!n.readAt ? "border-brand-orange/60 bg-orange-50/40 dark:bg-orange-950/15" : ""}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase tracking-wide text-brand-orange">{notificationCategoryLabels[n.category] ?? n.category}</p>
                    <h2 className="mt-0.5 font-extrabold">{n.title}</h2>
                    <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{n.body}</p>
                    <p className="mt-1.5 text-xs text-gray-500">{new Date(n.createdAt).toLocaleString("en-IN")}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    {n.href && <Link to={n.href} className="text-xs font-bold text-cta hover:underline">Open</Link>}
                    {!n.readAt && (
                      <button type="button" onClick={() => onMarkOne(n.id)} className="text-xs font-semibold text-gray-600 hover:underline dark:text-gray-300">Mark read</button>
                    )}
                  </div>
                </div>
              </article>
            ))}
            {state.meta?.totalPages > 1 && (
              <div className="flex justify-between pt-2 text-sm">
                <button type="button" disabled={!state.meta.hasPrevious} onClick={() => setPage(page - 1)} className="btn-secondary px-3 py-1.5 text-xs">Previous</button>
                <span className="text-xs text-gray-500">Page {state.meta.page} of {state.meta.totalPages}</span>
                <button type="button" disabled={!state.meta.hasNext} onClick={() => setPage(page + 1)} className="btn-secondary px-3 py-1.5 text-xs">Next</button>
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
