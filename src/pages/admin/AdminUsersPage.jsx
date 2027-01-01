import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  adminCard, adminInput, AdminPageHeader, adminPrimaryBtn, adminSecondaryBtn, ConfirmActionDialog, EmptyState,
  EntityDetailDrawer, ErrorState, LoadingSkeleton, Pagination, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { fetchCustomerDetail, fetchCustomers, restoreCustomer, restrictCustomer } from "@/lib/admin-api";
import { priceText } from "@/lib/catalogue";

const statusTone = (s) => (s === "ACTIVE" ? "emerald" : s === "SUSPENDED" ? "red" : "amber");

export default function AdminUsersPage() {
  const [params] = useSearchParams();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [closureOnly, setClosureOnly] = useState(params.get("hasClosureRequest") === "true");
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ pending: true });
  const [selected, setSelected] = useState(null);
  const [action, setAction] = useState(null);
  const [reason, setReason] = useState("");
  const [actionState, setActionState] = useState({});

  const load = useCallback((signal) => {
    fetchCustomers({ q: q.trim(), status, hasClosureRequest: closureOnly ? "true" : "", page, limit: 25 }, signal).then(
      (res) => { if (!signal?.aborted) setList({ rows: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setList({ error: err.message }); },
    );
  }, [q, status, closureOnly, page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function openDetail(id) {
    setActionState({});
    try {
      setSelected(await fetchCustomerDetail(id));
    } catch (err) {
      setActionState({ error: err.message });
    }
  }

  async function runAction() {
    if (!action || !selected) return;
    setActionState({ busy: true });
    try {
      const updated = action === "restrict"
        ? await restrictCustomer(selected.id, reason.trim())
        : await restoreCustomer(selected.id, reason.trim());
      setSelected(updated);
      setAction(null);
      setReason("");
      setActionState({ message: action === "restrict" ? "Customer restricted and active sessions revoked." : "Customer account restored." });
      load();
    } catch (err) {
      setActionState({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Customers"
        subtitle="Minimum necessary operational records. Password hashes, tokens, and raw credentials are never exposed."
      />

      <div className={`${adminCard} flex flex-wrap items-center gap-3`}>
        <label className="sr-only" htmlFor="customer-search">Search customers</label>
        <input id="customer-search" type="search" placeholder="Search name, email, or phone…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className={`${adminInput} max-w-sm`} />
        <label className="sr-only" htmlFor="customer-status">Filter by status</label>
        <select id="customer-status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="PENDING_VERIFICATION">Pending verification</option>
          <option value="SUSPENDED">Suspended</option>
          <option value="DEACTIVATED">Deactivated</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={closureOnly} onChange={(e) => { setClosureOnly(e.target.checked); setPage(1); }} />
          Open closure requests only
        </label>
      </div>

      {actionState.error && <ErrorState message={actionState.error} />}
      {actionState.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{actionState.message}</p>}
      {list.pending && <LoadingSkeleton rows={5} label="Loading customers…" />}
      {list.error && <ErrorState message={list.error} onRetry={() => load()} />}

      {!list.pending && !list.error && (
        list.rows.length === 0 ? (
          <EmptyState message="No customer accounts match those filters." />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/80">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Orders</th>
                  <th className="px-4 py-3">Observed Spend</th>
                  <th className="px-4 py-3">Joined</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {list.rows.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{u.name}</p>
                      <p className="text-xs text-slate-400">{u.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge label={u.status} tone={statusTone(u.status)} />
                      {u.closureRequest && <span className="ml-2 text-xs text-amber-300">Closure: {u.closureRequest.status}</span>}
                    </td>
                    <td className="px-4 py-3 tabular-nums">{u.orderCount}</td>
                    <td className="px-4 py-3 tabular-nums">{priceText(u.observedSpendMinor)}</td>
                    <td className="px-4 py-3 text-xs text-slate-400">{new Date(u.createdAt).toLocaleDateString("en-IN")}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => openDetail(u.id)} className={adminSecondaryBtn}>View</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <Pagination meta={list.meta} onPage={setPage} />

      <EntityDetailDrawer open={Boolean(selected)} title={selected ? `Customer: ${selected.name}` : ""} onClose={() => setSelected(null)}>
        {selected && (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-slate-300">{selected.email} {selected.phone ? `· ${selected.phone}` : ""}</p>
                <p className="mt-1 text-xs text-slate-400">Email verified: {selected.emailVerified ? "Yes" : "No"} · Paid: {priceText(selected.paymentSummary.totalCapturedMinor)} · Refunded: {priceText(selected.paymentSummary.totalRefundedMinor)}</p>
              </div>
              <StatusBadge label={selected.status} tone={statusTone(selected.status)} />
            </div>

            <div className="flex flex-wrap gap-2">
              {selected.status === "ACTIVE" && (
                <button type="button" onClick={() => { setAction("restrict"); setReason(""); }} className={adminPrimaryBtn}>Restrict account</button>
              )}
              {selected.status === "SUSPENDED" && selected.emailVerified && (
                <button type="button" onClick={() => { setAction("restore"); setReason(""); }} className={adminPrimaryBtn}>Restore account</button>
              )}
            </div>

            {selected.closureRequests.length > 0 && (
              <section className="rounded-xl border border-amber-900/60 bg-amber-950/30 p-3">
                <h3 className="font-semibold text-amber-200">Account closure requests</h3>
                <ul className="mt-2 space-y-1 text-xs text-amber-100">
                  {selected.closureRequests.map((c) => (
                    <li key={c.id}>{c.status} · Blockers: {c.blockers.length ? c.blockers.join(", ") : "None"}</li>
                  ))}
                </ul>
              </section>
            )}

            <section>
              <h3 className="font-semibold text-white">Recent orders ({selected.recentOrders.length})</h3>
              {selected.recentOrders.length === 0 ? <p className="mt-1 text-xs text-slate-400">No orders yet.</p> : (
                <ul className="mt-2 divide-y divide-slate-800 text-xs">
                  {selected.recentOrders.map((o) => (
                    <li key={o.orderNumber} className="flex justify-between py-1.5">
                      <span className="font-mono">{o.orderNumber} ({o.status})</span>
                      <span>{priceText(o.totalMinor)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <h3 className="font-semibold text-white">Restriction history</h3>
              {selected.restrictions.length === 0 ? <p className="mt-1 text-xs text-slate-400">No restriction events recorded.</p> : (
                <ul className="mt-2 space-y-1 text-xs text-slate-300">
                  {selected.restrictions.map((r) => (
                    <li key={r.id}>{r.action}: {r.reason} ({new Date(r.createdAt).toLocaleString("en-IN")})</li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </EntityDetailDrawer>

      <ConfirmActionDialog
        open={Boolean(action)}
        title={action === "restrict" ? "Restrict customer account" : "Restore customer account"}
        message={action === "restrict"
          ? "Suspending immediately revokes all active sessions for this customer. Historical orders and payments remain preserved."
          : "Restoring allows the customer to sign in again."}
        confirmLabel={action === "restrict" ? "Confirm restriction" : "Confirm restore"}
        busy={Boolean(actionState.busy)}
        onConfirm={runAction}
        onCancel={() => setAction(null)}
      >
        <label className="block text-sm text-slate-300">
          Reason (required)
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} className={`${adminInput} mt-1`} />
        </label>
      </ConfirmActionDialog>
    </div>
  );
}
