import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Truck } from "lucide-react";
import { priceText } from "@/lib/catalogue";
import {
  adminAssignDelivery, adminFetchDispatch, adminReassignDelivery, adminResolveDeliveryException,
} from "@/lib/delivery-agent-api";
import { assignmentStatuses, assignmentTone, deliveryLabel } from "@/lib/delivery-agent-labels";

const card = "rounded-2xl border border-slate-800 bg-slate-900 p-5";
const inputClass = "rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";

function Stat({ label, value }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-extrabold text-white">{value}</p>
    </div>
  );
}

export default function AdminDispatchPage() {
  const client = useQueryClient();
  const [status, setStatus] = useState("");
  const [selectedAgentByOrder, setSelectedAgentByOrder] = useState({});
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ["admin", "dispatch", status],
    queryFn: ({ signal }) => adminFetchDispatch({ status: status || undefined }, signal),
  });

  const data = query.data;
  const agents = data?.agents ?? [];

  async function act(work, msg) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      setNotice(msg);
      await client.invalidateQueries({ queryKey: ["admin", "dispatch"] });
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
          <h1 className="flex items-center gap-2 text-2xl font-extrabold"><Truck className="h-6 w-6 text-brand-orange" aria-hidden="true" /> Dispatch Board</h1>
          <p className="mt-1 text-sm text-slate-400">Assign packed orders to active delivery agents, handle reassignments, and resolve failed delivery exceptions.</p>
        </div>
        <div className="flex gap-2">
          <Link to="/admin/delivery-agents" className="rounded-xl border border-slate-700 px-4 py-2 text-sm font-semibold hover:bg-slate-800">Manage Agents</Link>
          <Link to="/admin/cash-handovers" className="rounded-xl bg-brand-orange px-4 py-2 text-sm font-semibold text-slate-950">Cash Handovers</Link>
        </div>
      </div>

      {data?.metrics && (
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Awaiting dispatch" value={data.metrics.awaitingDispatch} />
          <Stat label="Active / available agents" value={`${data.metrics.activeAgents} / ${data.metrics.availableAgents}`} />
          <Stat label="Completed / failed" value={`${data.metrics.completedDeliveries} / ${data.metrics.failedDeliveries}`} />
          <Stat label="Completion rate" value={data.metrics.completionRate === null ? "—" : `${data.metrics.completionRate}%`} />
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter dispatch orders" className={inputClass}>
          <option value="">Ready, in transit & failed</option>
          <option value="packed">Packed (ready)</option>
          <option value="out_for_delivery">Out for delivery</option>
          <option value="delivery_failed">Delivery failed</option>
          <option value="delivered">Delivered</option>
        </select>
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-950/60 p-3 text-sm text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-950/60 p-3 text-sm text-emerald-200">{notice}</p>}
      {query.isPending && <p role="status" className="text-sm text-slate-400">Loading dispatch queue…</p>}

      {data && data.orders.length === 0 ? (
        <div className={card}><p className="text-sm text-slate-400">No orders match this dispatch view.</p></div>
      ) : (
        <div className="space-y-3">
          {(data?.orders ?? []).map((order) => {
            const chosen = selectedAgentByOrder[order.orderNumber] ?? "";
            const eligible = agents.filter((a) => a.accountStatus === "ACTIVE" && (!order.zoneId || !a.zones.length || a.zones.includes(order.zoneId)));
            return (
              <article key={order.orderId} className={`${card} flex flex-wrap items-center justify-between gap-4`}>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link to={`/admin/orders/${encodeURIComponent(order.orderNumber)}`} className="font-mono text-sm font-bold text-brand-orange hover:underline">{order.orderNumber}</Link>
                    <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold">{order.status.replaceAll("_", " ")}</span>
                    {order.assignment && (
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${assignmentTone(order.assignment.status)}`}>
                        {deliveryLabel(assignmentStatuses, order.assignment.status)} · {order.assignment.agentName ?? "Agent"}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {order.zoneName ?? "No zone"} · {order.deliveryDate} {order.deliveryLabel ?? ""} · {order.paymentMethod.toUpperCase()} {priceText(order.totalMinor)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {order.status === "packed" && (
                    <>
                      <select
                        value={chosen}
                        onChange={(e) => setSelectedAgentByOrder({ ...selectedAgentByOrder, [order.orderNumber]: e.target.value })}
                        aria-label={`Select agent for ${order.orderNumber}`}
                        className={inputClass}
                      >
                        <option value="">Choose agent…</option>
                        {eligible.map((a) => (
                          <option key={a.userId} value={a.userId}>{a.displayName} ({a.availability}, {a.activeWorkload}/{a.maxQueuedAssignments})</option>
                        ))}
                      </select>
                      {!order.assignment ? (
                        <button
                          type="button"
                          disabled={busy || !chosen}
                          onClick={() => act(() => adminAssignDelivery(order.orderNumber, chosen), `Assigned ${order.orderNumber}.`)}
                          className="rounded-xl bg-brand-orange px-4 py-2 text-xs font-bold text-slate-950 disabled:opacity-45"
                        >
                          Assign
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy || !chosen}
                          onClick={() => act(() => adminReassignDelivery(order.orderNumber, { agentId: chosen, reason: "Reassigned from dispatch board", confirmCustodyTransfer: false }), `Reassigned ${order.orderNumber}.`)}
                          className="rounded-xl border border-amber-500 px-4 py-2 text-xs font-bold text-amber-300 disabled:opacity-45"
                        >
                          Reassign
                        </button>
                      )}
                    </>
                  )}
                  {order.status === "delivery_failed" && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => act(() => adminResolveDeliveryException(order.orderNumber, { action: "return_package", note: "Returned to kitchen" }), "Marked package returned.")}
                        className="rounded-xl border border-slate-600 px-3 py-1.5 text-xs font-semibold"
                      >
                        Mark returned
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => act(() => adminResolveDeliveryException(order.orderNumber, { action: "cancel", note: "Cancelled after failed delivery" }), "Order cancelled.")}
                        className="rounded-xl border border-red-600 px-3 py-1.5 text-xs font-semibold text-red-300"
                      >
                        Cancel order
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
