import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, MapPin, Truck } from "lucide-react";
import { accountCard, AccountPageHeader, ErrorState, LoadingSkeleton } from "@/components/account/AccountLayout";
import { useAuth } from "@/context/auth-context";
import { fetchOrderTracking, issueOrderDeliveryCode } from "@/lib/delivery-agent-api";
import { closingText, dayText } from "@/lib/delivery-labels";
import { orderLabel } from "@/lib/order-labels";

export default function OrderTrackingPage() {
  const { number } = useParams();
  const { user } = useAuth();
  const client = useQueryClient();
  const [issuedCode, setIssuedCode] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ["private", user.id, "order-tracking", number],
    queryFn: ({ signal }) => fetchOrderTracking(number, signal),
    // Poll every 15s only while the order is actively out for delivery.
    refetchInterval: (q) => (q.state.data?.status === "out_for_delivery" ? 15_000 : false),
  });

  async function generateCode() {
    setBusy(true);
    setError("");
    try {
      const result = await issueOrderDeliveryCode(number);
      setIssuedCode(result);
      await client.invalidateQueries({ queryKey: ["private", user.id, "order-tracking", number] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (query.isPending) return <LoadingSkeleton lines={5} label="Loading order tracking…" />;
  if (query.error) return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;

  const data = query.data;

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title={`Tracking ${data.orderNumber}`}
        subtitle={`Current status: ${orderLabel(data.status)}${data.delivery ? ` · Window: ${dayText(data.delivery.date)} (${data.delivery.label})` : ""}`}
        action={<Link to={`/account/orders/${encodeURIComponent(data.orderNumber)}`} className="btn-secondary px-4 py-2 text-xs">Order details</Link>}
      />

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}

      {/* Delivery partner & live location status */}
      <section className={`${accountCard} space-y-3`}>
        <h2 className="flex items-center gap-2 text-lg font-extrabold"><Truck className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Delivery status</h2>
        {data.assignment?.partnerName ? (
          <p className="text-sm">Delivery partner: <strong>{data.assignment.partnerName}</strong> ({data.assignment.vehicleType})</p>
        ) : (
          <p className="text-sm text-gray-600 dark:text-gray-300">No delivery partner assigned yet.</p>
        )}

        {data.status === "out_for_delivery" ? (
          data.tracking.location ? (
            <div className="rounded-2xl bg-emerald-50 p-4 text-sm text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100">
              <p className="flex items-center gap-2 font-bold"><MapPin className="h-4 w-4" aria-hidden="true" /> Latest accepted GPS update</p>
              <p className="mt-1 font-mono text-xs">
                {data.tracking.location.lat.toFixed(5)}, {data.tracking.location.lng.toFixed(5)} (±{Math.round(data.tracking.location.accuracyMeters)} m)
              </p>
              <p className="mt-1 text-xs">Updated {closingText(data.tracking.location.receivedAt)} IST</p>
              {data.tracking.location.qualityWarning && <p className="mt-1 text-xs text-amber-800">{data.tracking.location.qualityWarning}</p>}
              {!data.tracking.etaAvailable && <p className="mt-2 text-xs text-gray-600 dark:text-gray-300">Live road ETA is not configured; refer to your scheduled delivery window above.</p>}
            </div>
          ) : (
            <p className="rounded-2xl bg-gray-50 p-3 text-xs text-gray-600 dark:bg-gray-800/70 dark:text-gray-300">
              {data.tracking.enabled
                ? "Live location is not currently being shared by the delivery partner. Status updates automatically every 15 seconds."
                : "Live GPS tracking is disabled in this environment. Status updates come directly from recorded fulfillment events."}
            </p>
          )
        ) : data.status === "delivered" ? (
          <p className="rounded-2xl bg-emerald-50 p-3 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
            Delivered. Live agent location is no longer shared.
          </p>
        ) : null}
      </section>

      {/* Delivery proof code */}
      {data.status === "out_for_delivery" && data.proofCode.enabled && (
        <section className={`${accountCard} space-y-3`}>
          <h2 className="flex items-center gap-2 text-lg font-extrabold"><KeyRound className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Delivery verification code</h2>
          <p className="text-xs text-gray-600 dark:text-gray-300">Share this 6-digit code with your delivery partner only at actual handoff. Generating a new code invalidates the previous one.</p>
          {issuedCode && (
            <p className="rounded-2xl bg-gray-900 p-4 text-center font-mono text-3xl font-extrabold tracking-[0.4em] text-brand-orange">
              {issuedCode.code}
            </p>
          )}
          <button type="button" disabled={busy} onClick={generateCode} className="btn-primary px-5 py-2.5 text-sm">
            {issuedCode ? "Generate new code" : "Show new delivery code"}
          </button>
        </section>
      )}

      {/* Recorded timeline */}
      <section className={`${accountCard} space-y-3`}>
        <h2 className="text-lg font-extrabold">Recorded timeline</h2>
        {data.timeline.length === 0 ? (
          <p className="text-sm text-gray-500">No events recorded yet.</p>
        ) : (
          <ol className="space-y-3 border-l-2 border-brand-orange/40 pl-4 text-sm">
            {data.timeline.map((event, idx) => (
              <li key={`${event.at}-${idx}`}>
                <p className="font-bold">{orderLabel(event.status)}</p>
                <p className="text-xs text-gray-500">{closingText(event.at)} IST ({event.source})</p>
                {event.reason && <p className="text-xs text-gray-600 dark:text-gray-300">{event.reason}</p>}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
