import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote } from "lucide-react";
import { priceText } from "@/lib/catalogue";
import { adminListCashHandovers, adminReconcileCashHandover } from "@/lib/delivery-agent-api";
import { assignmentTone, deliveryLabel, handoverStatuses } from "@/lib/delivery-agent-labels";
import { closingText } from "@/lib/delivery-labels";

const card = "rounded-2xl border border-slate-800 bg-slate-900 p-5";

export default function AdminCashHandoversPage() {
  const client = useQueryClient();
  const [status, setStatus] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ["admin", "cash-handovers", status],
    queryFn: ({ signal }) => adminListCashHandovers({ status: status || undefined, limit: 50 }, signal),
  });
  const rows = query.data?.data ?? [];

  async function reconcile(handover, nextStatus) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await adminReconcileCashHandover(handover.id, { version: handover.version, status: nextStatus });
      setNotice(`${handover.handoverRef} marked ${nextStatus}.`);
      await client.invalidateQueries({ queryKey: ["admin", "cash-handovers"] });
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
          <h1 className="flex items-center gap-2 text-2xl font-extrabold"><Banknote className="h-6 w-6 text-brand-orange" aria-hidden="true" /> Cash Custody Handovers</h1>
          <p className="mt-1 text-sm text-slate-400">Reconcile physical cash handovers from delivery agents. Handovers never create duplicate customer revenue.</p>
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter handovers" className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm">
          <option value="">All statuses</option>
          {handoverStatuses.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-950/60 p-3 text-sm text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-950/60 p-3 text-sm text-emerald-200">{notice}</p>}

      <section className={card}>
        {query.isPending && <p role="status" className="text-sm text-slate-400">Loading handovers…</p>}
        {!query.isPending && rows.length === 0 && <p className="text-sm text-slate-400">No cash handover records yet.</p>}
        <ul className="divide-y divide-slate-800 text-sm">
          {rows.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-mono font-bold text-brand-orange">{h.handoverRef}</p>
                <p className="text-xs text-slate-400">
                  {h.collectionCount} orders · Expected {priceText(h.expectedMinor)} · Handed over {priceText(h.handedOverMinor)}
                  {h.discrepancyMinor !== 0 && ` · Diff ${priceText(h.discrepancyMinor)}`} · {closingText(h.recordedAt)} IST
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${assignmentTone(h.status)}`}>{deliveryLabel(handoverStatuses, h.status)}</span>
                {h.status !== "RECONCILED" && (
                  <>
                    <button type="button" disabled={busy} onClick={() => reconcile(h, "RECONCILED")} className="rounded-lg bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950">Reconcile</button>
                    <button type="button" disabled={busy} onClick={() => reconcile(h, "DISPUTED")} className="rounded-lg border border-red-600 px-3 py-1 text-xs font-semibold text-red-300">Dispute</button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
