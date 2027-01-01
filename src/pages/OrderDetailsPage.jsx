import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { DeliverySummary, OrderBadge, OrderTimeline, PurchasedItems } from "@/components/account/OrderSummary";
import ReorderResult from "@/components/account/ReorderResult";
import PaymentPanel from "@/components/payments/PaymentPanel";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import PageHero from "@/components/ui/PageHero";
import { useCart } from "@/context/CartContext";
import { priceText } from "@/lib/catalogue";
import { privateGet, privateWrite } from "@/lib/auth-client";
import { saveFile } from "@/lib/download";
import { orderTime, useLiveOrder } from "@/lib/orders";

const panel = "card-base p-5 sm:p-6";

export default function OrderDetailsPage() {
  const { number } = useParams();
  return <OrderDetails key={number} number={number} />;
}

function OrderDetails({ number }) {
  const path = `/orders/${encodeURIComponent(number)}`;
  const { data: order, pending, error, reload } = useLiveOrder(path);
  const cart = useCart();
  const [state, setState] = useState({});
  // "Cancel order" in the order history opens the form here.
  const [params] = useSearchParams();
  const [cancelling, setCancelling] = useState(params.has("cancel"));

  async function act(action, reason) {
    setState({ pending: action });
    try {
      if (action === "receipt") {
        saveFile(await privateGet(`${path}/receipt`, { download: true }), `FOODBOX-${order.orderNumber}-details.txt`);
        setState({ message: "Download started." });
      } else if (action === "cancel") {
        await privateWrite(`${path}/cancel`, "POST", { version: order.version, ...(reason && { reason }) });
        setState({ message: "Your order was cancelled." });
        setCancelling(false);
        reload();
      } else {
        const result = await cart.reorder(order.orderNumber);
        setState({ reordered: result });
      }
    } catch (failure) {
      setState({ error: failure });
      if (failure.status === 409) reload();
    }
  }

  return (
    <div className="min-h-screen bg-brand-cream pb-20 dark:bg-gray-950 dark:text-gray-100">
      <PageHero title="Order details" breadcrumbs={[{ label: "Dashboard", path: "/dashboard" }, { label: "Order details" }]} />
      <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="mx-auto max-w-6xl space-y-5 px-4 pt-8 sm:px-8">
        <Link to="/dashboard" className="inline-block text-sm font-bold text-cta">Back to order history</Link>
        {pending && <p role="status">Loading your order…</p>}
        {error && <CatalogueError error={error} retry={reload} />}
        {order && <>
          <header className={`${panel} flex flex-wrap items-start justify-between gap-3`}>
            <div className="min-w-0">
              <p className="break-all font-mono text-sm font-bold">{order.orderNumber}</p>
              <p className="mt-1 text-sm opacity-75">Placed {orderTime(order.createdAt)}</p>
            </div>
            <OrderBadge status={order.status} />
          </header>
          {order.status === "fulfillment_exception" && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">We hit a problem with this order and are looking into it.{!(order.payment?.capturedMinor > 0) && " You have not been charged."}</p>}
          {order.cancellation && <p className="text-sm">Cancelled by {order.cancellation.by === "customer" ? "you" : "FOODBOX"}.{order.cancellation.reason && ` Reason: ${order.cancellation.reason}`}</p>}
          <div className="grid items-start gap-5 lg:grid-cols-[1.2fr_1fr]">
            <div className="space-y-5">
              <div className={panel}><PurchasedItems order={order} /></div>
              <div className={panel}><DeliverySummary order={order} /></div>
              <div className={panel}><PaymentPanel order={order} onChanged={reload} /></div>
            </div>
            <div className="space-y-5">
              <div className={panel}><OrderTimeline order={order} /></div>
              <section className={`${panel} space-y-3`} aria-label="Order actions">
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={Boolean(state.pending) || cart.busy} className="btn-primary disabled:opacity-50" onClick={() => act("reorder")}>
                    {state.pending === "reorder" ? "Checking items…" : "Reorder available items"}
                  </button>
                  <Link to={`/account/orders/${encodeURIComponent(order.orderNumber)}/tracking`} className="btn-secondary">Track delivery</Link>
                  <button type="button" disabled={Boolean(state.pending)} className="btn-secondary disabled:opacity-50" onClick={() => act("receipt")}>
                    {state.pending === "receipt" ? "Preparing…" : "Order details as text"}
                  </button>
                  {!cancelling && order.canCancel && <button type="button" disabled={Boolean(state.pending)} className="px-2 font-semibold text-red-700 dark:text-red-300" onClick={() => setCancelling(true)}>Cancel order</button>}
                </div>
                {order.canCancel && order.cancelBefore && <p className="text-sm opacity-80">You can cancel until the kitchen starts, at the latest {orderTime(order.cancelBefore)}.</p>}
                {!order.canCancel && !["cancelled", "delivered"].includes(order.status) && <p className="text-sm opacity-80">This order can no longer be cancelled here.</p>}
                {cancelling && order.canCancel && <form className="space-y-3 border-t border-gray-200 pt-3 dark:border-gray-800" onSubmit={(event) => {
                  event.preventDefault();
                  void act("cancel", new FormData(event.currentTarget).get("reason").trim());
                }}>
                  {order.payment?.method === "online" && order.payment.capturedMinor > 0 && <p className="text-sm">You paid {priceText(order.payment.capturedMinor)} online. Cancelling does not send the money back on its own: the shop has to return it, and you can follow that here.</p>}
                  <label className="block text-sm font-semibold">Cancellation reason (optional)
                    <textarea maxLength={300} name="reason" className="mt-1 block w-full rounded-xl border border-gray-300 bg-transparent p-2" />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={Boolean(state.pending)} className="btn-primary disabled:opacity-50">{state.pending === "cancel" ? "Cancelling…" : "Confirm cancellation"}</button>
                    <button type="button" className="btn-secondary" disabled={Boolean(state.pending)} onClick={() => setCancelling(false)}>Keep order</button>
                  </div>
                </form>}
                {state.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{state.error.message}</p>}
                {state.message && <p role="status" className="text-sm">{state.message}</p>}
                {state.reordered && <ReorderResult result={state.reordered} />}
              </section>
            </div>
          </div>
        </>}
      </motion.div>
    </div>
  );
}
