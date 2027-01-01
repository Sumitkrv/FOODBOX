import { useState } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, Check, Clock3, ImageOff, X } from "lucide-react";
import LineBreakdown from "@/components/cart/LineBreakdown";
import PriceBreakdown from "@/components/cart/PriceBreakdown";
import { priceText } from "@/lib/catalogue";
import { addressLine } from "@/lib/delivery-labels";
import { orderLabel, orderStages, orderTime, paymentLabel, terminalStatuses } from "@/lib/orders";

export function OrderBadge({ status, staff = false }) {
  const tone = status === "fulfillment_exception" || status === "delivery_failed"
    ? (staff ? "bg-amber-500/15 text-amber-200" : "bg-amber-500/15 text-amber-900 dark:text-amber-200")
    : status === "cancelled" ? (staff ? "bg-red-500/15 text-red-200" : "bg-red-500/10 text-red-800 dark:text-red-200")
      : (staff ? "bg-emerald-500/15 text-emerald-300" : "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300");
  return <span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${tone}`}>{orderLabel(status)}</span>;
}

/** The recorded events in the order they happened, then the steps that are still ahead. */
export function OrderTimeline({ order, staff = false }) {
  const { history, status } = order;
  const reached = orderStages.indexOf(status);
  const ahead = !terminalStatuses.includes(status) && reached >= 0 ? orderStages.slice(reached + 1) : [];
  const steps = [...history.map((entry) => ({ ...entry, stage: entry.status })), ...ahead.map((stage) => ({ stage }))];
  const names = { ORDER_INGREDIENTS_ISSUED: "Ingredients issued", ORDER_EXCEPTION_RESOLVED: "Problem resolved" };
  return (
    <section aria-label="Order timeline">
      <h2 className="mb-4 text-xl font-extrabold">Order timeline</h2>
      <ol className="space-y-2.5">
        {steps.map((entry, index) => {
          const current = index === history.length - 1;
          const Icon = !entry.at ? Clock3 : entry.stage === "cancelled" || entry.stage === "delivery_failed" ? X : entry.stage === "fulfillment_exception" ? AlertTriangle : Check;
          const border = staff ? "border-slate-700" : "border-gray-200 dark:border-slate-700";
          return (
            <motion.li key={`${index}-${entry.stage}`} aria-current={current ? "step" : undefined} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
              className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${current ? "border-cta/50 bg-cta/10" : border}`}>
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${entry.at ? "text-cta" : "opacity-60"}`} aria-hidden="true" />
              <div className="min-w-0 flex-1 break-words">
                <p className="font-bold">{names[entry.event] ?? orderLabel(entry.stage)}{!entry.at && <span className="sr-only"> (not yet)</span>}</p>
                {entry.at && <time className="mt-1 block opacity-75" dateTime={entry.at}>{orderTime(entry.at)}</time>}
                {entry.reason && <p className="mt-1">{entry.reason}</p>}
                {staff && entry.note && entry.note !== entry.reason && <p className="mt-1">Staff note: {entry.note}</p>}
                {staff && entry.source && <p className="mt-1 text-xs capitalize opacity-70">{entry.source}</p>}
              </div>
            </motion.li>
          );
        })}
      </ol>
    </section>
  );
}

/** The picture as it was when the order was placed. The file may be gone since then. */
function ItemPicture({ src }) {
  const [gone, setGone] = useState(false);
  const box = "h-14 w-14 shrink-0 rounded-xl";
  if (!src || gone) return <span className={`${box} flex items-center justify-center bg-gray-500/15`} role="img" aria-label="Picture no longer available"><ImageOff className="h-5 w-5 opacity-60" aria-hidden="true" /></span>;
  return <img src={src} alt="" onError={() => setGone(true)} className={`${box} object-cover`} />;
}

export function PurchasedItems({ order, staff = false }) {
  return (
    <section>
      <h2 className="mb-2 text-xl font-extrabold">Meal kits in this box</h2>
      <ul className={`mb-4 divide-y ${staff ? "divide-slate-700" : "divide-gray-200 dark:divide-slate-700"}`}>
        {order.items.map((item) => (
          <li key={item._id} className="flex gap-3 py-3 text-sm">
            <ItemPicture src={item.image} />
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-3">
                <p className="min-w-0 break-words font-bold">{item.name}</p>
                <span className="shrink-0 font-semibold">{priceText(item.lineAmountMinor)}</span>
              </div>
              <LineBreakdown item={item} className="opacity-75" />
              {item.discountMinor > 0 && <p className="text-xs">Discount on this line −{priceText(item.discountMinor)}{item.taxMinor > 0 && `, tax ${priceText(item.taxMinor)}`}. Line total {priceText(item.totalMinor)}.</p>}
              {!(item.discountMinor > 0) && item.taxMinor > 0 && <p className="text-xs">Tax {priceText(item.taxMinor)}. Line total {priceText(item.totalMinor)}.</p>}
            </div>
          </li>
        ))}
      </ul>
      <PriceBreakdown pricing={order.pricing} deliveryKnown darkSurface={staff} />
    </section>
  );
}

export function DeliverySummary({ order }) {
  return (
    <section className="space-y-2 break-words text-sm">
      <h2 className="text-xl font-extrabold">Delivery</h2>
      {order.delivery && <p>{order.delivery.label} · {orderTime(order.delivery.startsAt)} to {orderTime(order.delivery.endsAt)}</p>}
      {order.delivery?.zoneName && <p>Delivery area: {order.delivery.zoneName}</p>}
      {order.address && <div>
        <p className="font-bold">{order.address.recipientName}</p>
        <p>{addressLine(order.address)}</p>
        <p>{order.address.phone}</p>
        {order.address.deliveryInstructions && <p className="mt-1">{order.address.deliveryInstructions}</p>}
      </div>}
    </section>
  );
}

export function PaymentSummary({ order }) {
  return (
    <section className="space-y-2 text-sm">
      <h2 className="text-xl font-extrabold">Payment</h2>
      <p>{orderLabel(order.payment?.method ?? order.paymentMethod)} · {paymentLabel(order.payment)}</p>
      {order.paymentDueAt && <p>Payment due by {orderTime(order.paymentDueAt)}</p>}
      {order.payment?.capturedAt && <p>Paid {priceText(order.payment.capturedMinor)} · {orderTime(order.payment.capturedAt)}</p>}
      {order.payment?.refundedMinor > 0 && <p>Refunded {priceText(order.payment.refundedMinor)}</p>}
      {order.payment?.refundPendingMinor > 0 && <p>Refund being processed {priceText(order.payment.refundPendingMinor)}</p>}
      {order.payment?.refundDueMinor > 0 && <p>Refund due {priceText(order.payment.refundDueMinor)}</p>}
    </section>
  );
}
