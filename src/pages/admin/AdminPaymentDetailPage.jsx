import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ActionError } from "@/components/admin/feedback";
import RefundForm from "@/components/admin/RefundForm";
import { panel, secondary } from "@/components/admin/styles";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { privateWrite } from "@/lib/auth-client";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { newKey } from "@/lib/guest-cart";
import { orderLabel, orderTime, paymentLabel } from "@/lib/orders";
import { attemptLabels, eventText, exceptionLabels, instrumentLabels, refundLabels } from "@/lib/payment-labels";
import { refundTargets } from "@/lib/refund-targets";

export default function AdminPaymentDetailPage() {
  const { id } = useParams();
  return <Detail key={id} id={id} />;
}

function Facts({ rows }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2">
      {rows.filter(Boolean).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-slate-400">{label}</dt><dd className="break-all font-semibold">{value}</dd></div>)}
    </dl>
  );
}

function Listing({ title, empty, items }) {
  return (
    <section className={`${panel} space-y-2 text-sm`} aria-label={title}>
      <h2 className="text-lg font-bold">{title}</h2>
      {items.length === 0 ? <p className="text-slate-400">{empty}</p> : <ul className="divide-y divide-slate-800">{items}</ul>}
    </section>
  );
}

function Detail({ id }) {
  const path = `/admin/payments/${encodeURIComponent(id)}`;
  const { data: payment, pending, error, reload } = useCatalogue(path, { privateAccess: true, live: true });
  const [check, setCheck] = useState({});
  const sent = useRef(null);

  async function reconcile() {
    sent.current ??= newKey();
    setCheck({ pending: true });
    try {
      await privateWrite(`${path}/reconcile`, "POST", {}, { idempotencyKey: sent.current, timeoutMs: 30_000 });
      sent.current = null;
      setCheck({ message: "Checked with the gateway. The page shows what it reported." });
    } catch (failure) {
      if (failure.status !== 0 && failure.status < 500) sent.current = null;
      setCheck({ error: failure });
    }
    reload();
  }

  return (
    <div className="min-w-0 space-y-4">
      <Link to="/admin/payments" className="text-sm font-semibold text-brand-orange hover:underline">Back to payments</Link>
      {pending && <p role="status">Loading payment…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {payment && <>
        <header className={`${panel} space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="break-all text-lg font-bold">{payment.orderNumber}</h1>
              <p className="text-sm text-slate-300">{orderLabel(payment.method)} · {paymentLabel(payment)} · order {orderLabel(payment.orderStatus).toLowerCase()}</p>
              {payment.mode === "test" && <p className="mt-1 inline-block rounded-md bg-sky-950 px-2 py-1 text-xs font-semibold text-sky-200">Test mode, no real money</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Link className={secondary} to={`/admin/orders/${payment.orderNumber}`}>Open the order</Link>
              {payment.canReconcile && <button type="button" className={secondary} disabled={check.pending} onClick={reconcile}>{check.pending ? "Checking…" : "Check with the gateway"}</button>}
              <button type="button" className={secondary} onClick={reload}>Refresh</button>
            </div>
          </div>
          <ActionError error={check.error} />
          {check.message && <p role="status" className="text-sm text-emerald-300">{check.message}</p>}
          {payment.exception && <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100">
            <p className="font-bold">{exceptionLabels[payment.exception.code]} · since {orderTime(payment.exception.at)}</p>
            <p>{payment.exception.message}</p>
          </div>}
          <Facts rows={[
            ["Amount", priceText(payment.amountMinor)], ["Received", priceText(payment.capturedMinor)], ["Refunded", priceText(payment.refundedMinor)],
            payment.refundPendingMinor > 0 && ["Refund on its way", priceText(payment.refundPendingMinor)], payment.refundDueMinor > 0 && ["Still due to the customer", priceText(payment.refundDueMinor)],
            payment.capturedAt && ["Received at", orderTime(payment.capturedAt)], payment.instrument && ["Paid with", instrumentLabels[payment.instrument]],
            payment.providerOrderId && ["Gateway order", payment.providerOrderId], payment.providerPaymentId && ["Gateway payment", payment.providerPaymentId],
            ["Customer", payment.customer ? `${payment.customer.name} · ${payment.customer.email}` : "Unavailable"],
            payment.check && ["Automatic checks", payment.check.status === "done" ? `Finished after ${payment.check.attempts}` : payment.check.status === "exhausted" ? "Gave up. Check by hand." : `Next ${orderTime(payment.check.nextRunAt)}${payment.check.lastError ? `, last answer: ${payment.check.lastError}` : ""}`],
          ]} />
        </header>
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <div className="min-w-0 space-y-4">
            {payment.method === "online" && <Listing title="Attempts" empty="The customer has not finished an attempt." items={payment.attempts.map((attempt) => (
              <li key={attempt.id} className="py-2">
                <p className="font-semibold">{priceText(attempt.amountMinor)} · {attemptLabels[attempt.status]}{attempt.extra && " · extra charge"}</p>
                <p className="break-all font-mono text-xs text-slate-400">{attempt.providerPaymentId}</p>
                <p className="text-slate-400">{orderTime(attempt.at)}{attempt.instrument && ` · ${instrumentLabels[attempt.instrument]}`}{attempt.errorReason && ` · ${attempt.errorReason}`}</p>
              </li>
            ))} />}
            {payment.collection && <section className={`${panel} space-y-2`} aria-label="Cash collection">
              <h2 className="text-lg font-bold">Cash collection</h2>
              <Facts rows={[["Amount", priceText(payment.collection.amountMinor)], ["Recorded by", payment.collection.collectedBy], ["At", orderTime(payment.collection.collectedAt)],
                payment.collection.reference && ["Reference", payment.collection.reference], payment.collection.note && ["Note", payment.collection.note]]} />
            </section>}
            <Listing title="Refunds" empty="No refunds." items={payment.refunds.map((refund) => (
              <li key={refund.id} className="py-2">
                <p className="font-semibold">{priceText(refund.amountMinor)} · {refundLabels[refund.status]}{refund.extraCharge && " · extra charge"}</p>
                <p className="break-words">{refund.reason}</p>
                <p className="break-all text-xs text-slate-400">{orderTime(refund.createdAt)} · {refund.source === "gateway" ? "made at the gateway" : refund.requestedBy}{refund.offlineReference && ` · proof ${refund.offlineReference}`}{refund.providerRefundId && ` · ${refund.providerRefundId}`}{refund.failureCode && ` · ${refund.failureCode}`}</p>
              </li>
            ))} />
            {refundTargets(payment).length > 0 && <RefundForm payment={payment} onDone={reload} />}
          </div>
          <Listing title="History" empty="Nothing recorded." items={payment.events.map((event, index) => (
            <li key={index} className="py-2">
              <p className="font-semibold">{eventText(event.type)}{event.amountMinor !== undefined && ` · ${priceText(event.amountMinor)}`}</p>
              <p className="text-slate-400">{orderTime(event.at)} · {event.source}{event.actor && ` · ${event.actor}`}</p>
              {event.note && <p className="break-words">{event.note}</p>}
            </li>
          ))} />
        </div>
      </>}
    </div>
  );
}
