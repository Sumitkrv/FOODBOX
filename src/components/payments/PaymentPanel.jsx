import { useEffect } from "react";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { clockText } from "@/lib/delivery-labels";
import { orderLabel, orderTime, paymentLabel } from "@/lib/orders";
import { attemptLabels, instrumentLabels, paymentUnsettled, refundLabels } from "@/lib/payment-labels";
import { stageText, useOnlinePayment } from "@/lib/use-online-payment";
import DocumentButton from "./DocumentButton";

const note = "rounded-xl bg-amber-50 p-3 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100";

function Amounts({ payment }) {
  const rows = [
    ["Order total", payment.totalMinor],
    [payment.method === "cod" ? "Cash received" : "Paid online", payment.capturedMinor || null],
    ["Still to pay", payment.outstandingMinor || null],
    ["Refunded", payment.refundedMinor || null],
    ["Refund being processed", payment.refundPendingMinor || null],
    ["Refund still due to you", payment.refundDueMinor || null],
  ].filter(([, amount]) => amount !== null);
  return (
    <dl className="space-y-1">
      {rows.map(([label, amount]) => <div key={label} className="flex justify-between gap-3"><dt>{label}</dt><dd className="font-semibold">{priceText(amount)}</dd></div>)}
    </dl>
  );
}

/**
 * The money side of one order, read from the API. It keeps asking while the answer can still change, and
 * tells the page when the payment changed the order.
 */
export default function PaymentPanel({ order, onChanged }) {
  const number = order.orderNumber;
  const { data: payment, pending, error, reload } = useCatalogue(`/orders/${number}/payment`, { privateAccess: true, live: true, fresh: true });
  const online = useOnlinePayment();
  const unsettled = paymentUnsettled(payment);
  useEffect(() => {
    if (!unsettled) return;
    const interval = window.setInterval(() => { if (!document.hidden) reload(); }, 10_000);
    return () => window.clearInterval(interval);
  }, [unsettled, reload]);
  // The order was changed elsewhere, such as by a cancellation: the money side is read again.
  useEffect(() => { reload(); }, [order.version, reload]);
  const seen = payment?.orderStatus;
  useEffect(() => { if (seen && seen !== order.status) onChanged(); }, [seen, order.status, onChanged]);

  async function retry() {
    await online.pay(payment.retry);
    reload();
    onChanged();
  }

  return (
    <section className="space-y-3 text-sm" aria-label="Payment">
      <h2 className="text-xl font-extrabold">Payment</h2>
      {pending && <p role="status">Loading the payment…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {payment && <>
        <p className="font-bold">{orderLabel(payment.method)} · {paymentLabel(payment)}</p>
        <p role="status" className={unsettled || payment.refundDueMinor > 0 ? note : undefined}>{payment.message}</p>
        <Amounts payment={payment} />
        {payment.capturedAt && <p>{payment.method === "cod" ? "Received" : "Verified"} {orderTime(payment.capturedAt)}{payment.instrument && ` · ${instrumentLabels[payment.instrument]}`}{payment.reference && ` · Reference ${payment.reference}`}</p>}
        {payment.method === "online" && payment.attempts.length > 0 && (
          <div>
            <h3 className="font-bold">Payment attempts</h3>
            <ul className="mt-1 space-y-1">{payment.attempts.map((attempt) => <li key={attempt.at}>{attemptLabels[attempt.status]}{attempt.instrument && ` · ${instrumentLabels[attempt.instrument]}`} · {orderTime(attempt.at)}</li>)}</ul>
          </div>
        )}
        {payment.refunds.length > 0 && (
          <div>
            <h3 className="font-bold">Refunds</h3>
            <ul className="mt-1 space-y-1">{payment.refunds.map((refund) => <li key={refund.at}>{priceText(refund.amountMinor)} · {refundLabels[refund.status]} · {refund.channel === "offline" ? "returned by the shop" : "to the way you paid"} · {orderTime(refund.processedAt ?? refund.at)}</li>)}</ul>
          </div>
        )}
        {payment.canRetry && <p>Your items are held until <strong>{clockText(payment.retry.expiresAt)}</strong>.</p>}
        {online.error && <p role="alert" className="text-red-700 dark:text-red-300">{online.error.message}</p>}
        {online.notice && <p role="alert" className={note}>{online.notice}</p>}
        <div className="flex flex-wrap items-start gap-2">
          {payment.canRetry && <button type="button" className="btn-primary disabled:opacity-50" disabled={online.busy} onClick={retry}>{online.busy ? stageText[online.stage] : `Pay ${priceText(payment.outstandingMinor)} now`}</button>}
          {unsettled && <button type="button" className="btn-secondary" onClick={reload}>Check status</button>}
          {payment.document && <DocumentButton path={`/orders/${number}/invoice`} orderNumber={number} document={payment.document} />}
        </div>
      </>}
    </section>
  );
}
