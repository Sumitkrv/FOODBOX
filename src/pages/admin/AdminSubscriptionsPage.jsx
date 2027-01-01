import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Repeat, RefreshCw } from "lucide-react";
import { priceText } from "@/lib/catalogue";
import { closingText, dayText } from "@/lib/delivery-labels";
import {
  adminGetSubscription, adminListSubscriptions, adminReconcileSubscription, adminSubscriptionSummary,
} from "@/lib/subscription-api";
import {
  billingModes, boxEventLabel, cycleStatuses, frequencies, subscriptionLabel, subscriptionStatuses, subscriptionTone,
} from "@/lib/subscription-labels";

const card = "rounded-2xl border border-slate-800 bg-slate-900 p-5";
const inputClass = "rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-white">{value}</p>
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

export default function AdminSubscriptionsPage() {
  const client = useQueryClient();
  const [status, setStatus] = useState("");
  const [billingMode, setBillingMode] = useState("");
  const [search, setSearch] = useState("");
  const [attention, setAttention] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const summaryQuery = useQuery({
    queryKey: ["admin", "subscriptions", "summary"],
    queryFn: ({ signal }) => adminSubscriptionSummary(signal),
  });
  const listQuery = useQuery({
    queryKey: ["admin", "subscriptions", "list", status, billingMode, search, attention],
    queryFn: ({ signal }) => adminListSubscriptions({
      status: status || undefined,
      billingMode: billingMode || undefined,
      q: search.trim() || undefined,
      attention: attention ? "true" : undefined,
      page: 1,
      limit: 50,
    }, signal),
  });
  const detailQuery = useQuery({
    queryKey: ["admin", "subscriptions", "detail", selectedId],
    queryFn: ({ signal }) => adminGetSubscription(selectedId, signal),
    enabled: Boolean(selectedId),
  });

  const summary = summaryQuery.data;
  const rows = listQuery.data?.data ?? [];
  const detail = detailQuery.data;

  async function handleReconcile() {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await adminReconcileSubscription(selectedId);
      client.setQueryData(["admin", "subscriptions", "detail", selectedId], updated);
      await client.invalidateQueries({ queryKey: ["admin", "subscriptions"] });
      setNotice("Reconciliation completed from authoritative records.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            <Repeat className="h-6 w-6 text-brand-orange" aria-hidden="true" />
            Subscriptions
          </h1>
          <p className="mt-1 text-sm text-slate-400">Monitor recurring agreements, upcoming cycles, payment exceptions, and reconciliation status.</p>
        </div>
        <Link to="/admin/subscriptions/forecast" className="min-h-10 rounded-xl bg-brand-orange px-4 py-2 text-sm font-semibold text-slate-950">
          Ingredient demand forecast →
        </Link>
      </div>

      {summary && (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Subscription figures">
          <Stat label="Total subscriptions" value={summary.total} hint={`${summary.byStatus.ACTIVE ?? 0} active · ${summary.byStatus.PAUSED ?? 0} paused`} />
          <Stat label="Upcoming confirmed" value={summary.upcomingConfirmedDeliveries} hint={`${summary.awaitingSelection} awaiting selection · ${summary.failedDeliveries} failed`} />
          <Stat label="Verified collections" value={priceText(summary.payments.collectedMinor)} hint={`${summary.payments.successful} paid · ${priceText(summary.payments.refundDueMinor)} refund due`} />
          <Stat
            label="Est. monthly value"
            value={summary.estimatedMonthlyMinor === null ? "—" : priceText(summary.estimatedMonthlyMinor)}
            hint="Estimate from active plans (not collected revenue)"
          />
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Reference (e.g. SUB-...)" aria-label="Search by reference" className={inputClass} />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className={inputClass}>
          <option value="">All statuses</option>
          {subscriptionStatuses.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
        <select value={billingMode} onChange={(e) => setBillingMode(e.target.value)} aria-label="Filter by billing mode" className={inputClass}>
          <option value="">All billing modes</option>
          {billingModes.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={attention} onChange={(e) => setAttention(e.target.checked)} className="accent-brand-orange" />
          Needs attention only
        </label>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[1.2fr_1fr]">
        <section className={card}>
          {listQuery.isPending && <p role="status" className="text-sm text-slate-400">Loading subscriptions…</p>}
          {listQuery.error && <p role="alert" className="text-sm text-red-400">{listQuery.error.message}</p>}
          {!listQuery.isPending && rows.length === 0 && <p className="text-sm text-slate-400">No subscriptions match these filters.</p>}
          {rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="py-2 pr-3">Reference</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Plan</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {rows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => { setSelectedId(row.id); setError(""); setNotice(""); }}
                      className={`cursor-pointer hover:bg-slate-800/70 ${selectedId === row.id ? "bg-slate-800" : ""}`}
                    >
                      <td className="py-2.5 pr-3 font-mono text-xs font-semibold text-brand-orange">{row.reference}</td>
                      <td className="py-2.5 pr-3 text-xs">{row.customer.name ?? row.customer.id}</td>
                      <td className="py-2.5 pr-3 text-xs">{row.planName} v{row.planVersion}<br /><span className="text-slate-400">{subscriptionLabel(frequencies, row.frequency)}</span></td>
                      <td className="py-2.5 pr-3"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${subscriptionTone(row.status)}`}>{subscriptionLabel(subscriptionStatuses, row.status)}</span></td>
                      <td className="py-2.5 text-right text-xs font-bold tabular-nums">{priceText(row.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={`${card} space-y-4`}>
          {!selectedId && <p className="text-sm text-slate-400">Select a subscription to inspect cycles, consents, and gateway state.</p>}
          {detailQuery.isPending && selectedId && <p role="status" className="text-sm text-slate-400">Loading details…</p>}
          {detail && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-lg font-extrabold">{detail.reference}</h2>
                  <p className="text-xs text-slate-400">{detail.planName} v{detail.planVersion} · {subscriptionLabel(billingModes, detail.billingMode)}</p>
                </div>
                <button type="button" disabled={busy} onClick={handleReconcile} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-50">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reconcile
                </button>
              </div>
              {error && <p role="alert" className="rounded-xl bg-red-950/60 p-3 text-xs text-red-200">{error}</p>}
              {notice && <p role="status" className="rounded-xl bg-emerald-950/60 p-3 text-xs text-emerald-200">{notice}</p>}
              {detail.notice && <p className="rounded-xl bg-amber-950/50 p-3 text-xs text-amber-200">{detail.notice.message}</p>}
              {detail.gateway && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs">
                  <p className="font-bold text-slate-200">Razorpay ({detail.gateway.mode})</p>
                  <p className="mt-1 text-slate-400">ID: {detail.gateway.subscriptionId ?? "pending"} · Status: {detail.gateway.status ?? "unknown"} · Paid: {detail.gateway.paidCount ?? 0}/{detail.gateway.totalCount}</p>
                  {detail.gateway.lastError && <p className="mt-1 text-red-300">Last error: {detail.gateway.lastError}</p>}
                </div>
              )}
              {detail.job && (
                <p className="text-xs text-slate-400">Job: <strong>{detail.job.status}</strong> (attempts: {detail.job.attempts}, next: {closingText(detail.job.nextRunAt)} IST)</p>
              )}

              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">Cycles ({detail.cycles.length})</h3>
                <ul className="max-h-56 space-y-1.5 overflow-y-auto text-xs">
                  {detail.cycles.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 p-2">
                      <span>{dayText(c.date)}{c.order ? ` · ${c.order.orderNumber}` : ""}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${subscriptionTone(c.status)}`}>{subscriptionLabel(cycleStatuses, c.status)}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">History</h3>
                <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-slate-300">
                  {detail.history.slice(0, 15).map((h, i) => (
                    <li key={`${h.at}-${i}`} className="flex justify-between gap-2">
                      <span>{boxEventLabel(h.type)} ({h.source})</span>
                      <span className="text-slate-500">{closingText(h.at)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
