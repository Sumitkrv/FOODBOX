import { useQuery } from "@tanstack/react-query";
import { agentCard } from "@/pages/delivery/DeliveryAgentLayout";
import { useAuth } from "@/context/auth-context";
import { priceText } from "@/lib/catalogue";
import { fetchAgentCashLedger } from "@/lib/delivery-agent-api";
import { assignmentTone, deliveryLabel, handoverStatuses } from "@/lib/delivery-agent-labels";
import { closingText } from "@/lib/delivery-labels";

export default function DeliveryAgentCashLedgerPage() {
  const { user } = useAuth();
  const query = useQuery({ queryKey: ["private", user.id, "agent-cash-ledger"], queryFn: ({ signal }) => fetchAgentCashLedger(signal) });
  const data = query.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold">COD Cash Custody Ledger</h1>
        <p className="mt-1 text-xs text-gray-500">Tracks cash collected and handed over to FOODBOX. Handovers are custody transfers, not additional revenue.</p>
      </div>

      {query.isPending && <p role="status" className="text-sm">Loading cash ledger…</p>}
      {query.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{query.error.message}</p>}

      {data && (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className={agentCard}><p className="text-xs text-gray-500">Total collected</p><p className="mt-1 text-2xl font-extrabold">{priceText(data.summary.totalCollectedMinor)}</p></div>
            <div className={agentCard}><p className="text-xs text-gray-500">Reconciled</p><p className="mt-1 text-2xl font-extrabold text-emerald-700 dark:text-emerald-300">{priceText(data.summary.reconciledMinor)}</p></div>
            <div className={agentCard}><p className="text-xs text-gray-500">Pending custody</p><p className="mt-1 text-2xl font-extrabold text-amber-700 dark:text-amber-300">{priceText(data.summary.pendingCustodyMinor)}</p></div>
          </section>

          <section className={`${agentCard} space-y-3`}>
            <h2 className="text-lg font-extrabold">Collections</h2>
            {data.collections.length === 0 ? (
              <p className="text-sm text-gray-500">No COD collections recorded yet.</p>
            ) : (
              <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
                {data.collections.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <p className="font-bold">{c.orderNumber}</p>
                      <p className="text-xs text-gray-500">{closingText(c.collectedAt)} IST</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${assignmentTone(c.custodyStatus)}`}>
                        {deliveryLabel(handoverStatuses, c.custodyStatus)}
                      </span>
                      <span className="font-bold tabular-nums">{priceText(c.amountMinor)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={`${agentCard} space-y-3`}>
            <h2 className="text-lg font-extrabold">Handovers</h2>
            {data.handovers.length === 0 ? (
              <p className="text-sm text-gray-500">No handover records yet.</p>
            ) : (
              <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
                {data.handovers.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <div>
                      <p className="font-bold">{h.handoverRef}</p>
                      <p className="text-xs text-gray-500">{h.collectionCount} orders · {closingText(h.recordedAt)} IST</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${assignmentTone(h.status)}`}>{deliveryLabel(handoverStatuses, h.status)}</span>
                      <span className="font-bold tabular-nums">{priceText(h.handedOverMinor)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
