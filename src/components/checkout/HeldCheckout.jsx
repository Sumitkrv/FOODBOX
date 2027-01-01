import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Clock3 } from "lucide-react";
import ConfirmBox from "@/components/ui/ConfirmBox";
import { priceText } from "@/lib/catalogue";
import { nearlyOver, timeLeft } from "@/lib/checkout-steps";
import { addressLine, clockText, longDayText, timeLeftText, windowText } from "@/lib/delivery-labels";
import { orderPath } from "@/lib/orders";
import { stageText } from "@/lib/use-online-payment";
import OrderItems from "./OrderItems";

/**
 * Counts down between two answers of the API. It starts from the two times inside the answer, so the
 * clock of the browser plays no role. At zero it only asks the API again, which alone decides.
 */
function useTimeLeft(session, receivedAt, onOver) {
  const [now, setNow] = useState(receivedAt);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = timeLeft(session, Math.max(0, now - receivedAt)), over = left <= 0;
  const asked = useRef(0);
  useEffect(() => {
    // Asks at most every five seconds, in case the answer comes a moment before the end.
    if (!over || now - asked.current < 5000) return;
    asked.current = now;
    onOver();
  }, [over, now, onOver]);
  return left;
}

function MethodChoice({ methods, chosen, total, disabled, onChoose }) {
  const about = {
    online: "In Razorpay's secure window, with the ways it offers, such as UPI or a card. FOODBOX never sees your card or bank details.",
    cod: `You pay ${priceText(total)} in cash when the box arrives.`,
  };
  return (
    <fieldset className="space-y-2" disabled={disabled}>
      <legend className="mb-1 font-bold">How would you like to pay?</legend>
      {methods.map(({ id, label }) => (
        <label key={id} className={`flex min-h-11 cursor-pointer gap-3 rounded-xl border p-3 ${id === chosen ? "border-cta bg-orange-50 dark:bg-orange-950/30" : "border-gray-200 dark:border-gray-700"}`}>
          <input type="radio" name="payment-method" className="mt-0.5" checked={id === chosen} onChange={() => onChoose(id)} />
          <span className="min-w-0"><strong>{label}</strong><br />{about[id]}</span>
        </label>
      ))}
    </fieldset>
  );
}

export default function HeldCheckout({ session, receivedAt, pending, online, onReload, onPay, onOrder, onCancel }) {
  const [asking, setAsking] = useState(false);
  const [chosen, setChosen] = useState(null);
  const left = useTimeLeft(session, receivedAt, onReload);
  const soon = left <= nearlyOver, over = left <= 0;
  const { delivery, address, pricing, paymentMethods, payment } = session;
  const method = paymentMethods.find(({ id }) => id === chosen)?.id ?? paymentMethods[0]?.id;
  const busy = Boolean(pending) || online.busy;
  // Money may be on its way: paying again now could charge twice.
  const waiting = ["authorized", "reconciliation_required", "captured"].includes(payment?.status);
  const total = priceText(pricing.totalMinor);
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-extrabold">Reserved for you</h2>
      <div className={`flex flex-wrap items-center gap-3 rounded-2xl p-4 ${soon ? "bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-100" : "bg-emerald-50 text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100"}`}>
        <Clock3 className="h-6 w-6 shrink-0" aria-hidden="true" />
        <div className="min-w-0 flex-1 text-sm">
          <p>{pricing.couponCode ? "Your ingredients, your delivery place, and your coupon" : "Your ingredients and your delivery place"} are kept until <strong>{clockText(session.expiresAt)}</strong>.</p>
          <p role="status" className="font-semibold empty:hidden">{over ? "The time is over. Checking…" : soon ? "Less than two minutes left." : ""}</p>
        </div>
        <p role="timer" aria-label="Time left" className="text-3xl font-extrabold tabular-nums">{timeLeftText(left)}</p>
      </div>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div><dt className="font-bold">Delivery</dt><dd>{longDayText(delivery.date)}, {windowText(delivery)}</dd></div>
        <div className="min-w-0"><dt className="font-bold">Address</dt><dd className="break-words">{address.recipientName}, {addressLine(address)}</dd></div>
      </dl>
      <OrderItems items={session.items} />
      {payment && <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
        <p>A payment was started for this checkout. If money left your account, do not pay again. <Link className="font-semibold underline" to={orderPath(payment.orderNumber)}>Check the status of the order</Link></p>
      </div>}
      <div className="rounded-2xl border border-gray-200 p-4 text-sm dark:border-gray-700">
        {!paymentMethods.length ? <p role="alert">No way to pay is available at the moment, so this order cannot be placed.</p>
          : paymentMethods.length > 1 ? <MethodChoice methods={paymentMethods} chosen={method} total={pricing.totalMinor} disabled={busy} onChoose={setChosen} />
            : <><p className="font-bold">Payment</p>{method === "cod"
              ? <p>{paymentMethods[0].label}: you pay {total} when the box arrives. Online payment is not available yet, and nothing is charged now.</p>
              : <p>{paymentMethods[0].label}: {total} in Razorpay's secure window. FOODBOX never sees your card or bank details.</p>}</>}
      </div>
      {online.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{online.error.message}</p>}
      {online.notice && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">{online.notice}</p>}
      <div className="flex flex-wrap gap-3">
        {method === "online"
          ? <button type="button" className="btn-primary disabled:opacity-50" disabled={busy || over || waiting} onClick={onPay}>{online.busy ? stageText[online.stage] : `${payment ? "Try payment again" : "Pay"} · ${total}`}</button>
          : <button type="button" className="btn-primary disabled:opacity-50" disabled={busy || over || !method} onClick={onOrder}>{pending === "order" ? "Confirming…" : `Place order · ${total}`}</button>}
        <button type="button" className="btn-secondary disabled:opacity-50" disabled={busy} onClick={() => setAsking(true)}>{pending === "cancel" ? "Releasing…" : "Cancel checkout"}</button>
      </div>
      <p role="status" className="sr-only">{online.busy ? stageText[online.stage] : ""}</p>
      <p className="text-xs text-gray-600 dark:text-gray-400">{method === "online" || payment ? "The order is confirmed only after the payment is verified." : "This is not an order yet."} {!payment && "Changing your cart or this address ends the reservation."}</p>
      {asking && (
        <ConfirmBox title="Cancel this checkout?" confirm="Cancel checkout" cancel="Keep it" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); onCancel(); }}>
          <p>The reservation ends and others can take the delivery place. Your cart stays as it is.</p>
          {payment && <p className="mt-2">The unpaid order is cancelled with it. If a payment already went through, it is recorded and the shop returns the money.</p>}
        </ConfirmBox>
      )}
    </div>
  );
}
