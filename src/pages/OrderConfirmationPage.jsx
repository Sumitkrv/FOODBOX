import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { DeliverySummary, PurchasedItems } from "@/components/account/OrderSummary";
import PaymentArt from "@/components/payments/PaymentArt";
import PaymentPanel from "@/components/payments/PaymentPanel";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { orderLabel, orderPath, useLiveOrder } from "@/lib/orders";

const panel = "card-base p-5 sm:p-6";

/** What happened, in the words of a heading. Only a confirmed order is called a success. */
function outcome(order) {
  if (order.status === "cancelled") return { art: order.payment?.capturedMinor > 0 ? "refund" : "failed", title: "Order cancelled" };
  if (order.status !== "pending_payment") return { art: "success", title: `Order ${orderLabel(order.status).toLowerCase()}` };
  if (order.payment?.status === "failed") return { art: "failed", title: "Payment did not go through" };
  return { art: "pending", title: "Payment not confirmed yet" };
}

/** Shown after an order was placed. Everything on it comes from the saved order, never from the browser. */
export default function OrderConfirmationPage() {
  const { number } = useParams();
  const { data: order, pending, error, reload } = useLiveOrder(`/orders/${encodeURIComponent(number)}`);
  useEffect(() => { window.scrollTo({ top: 0, behavior: "instant" }); }, [number]);
  const shown = order && outcome(order);
  return (
    <div data-dark-mode-top className="min-h-screen bg-brand-cream px-4 py-28 text-gray-900 dark:bg-gray-950 dark:text-white sm:px-5">
      <div className="mx-auto max-w-3xl space-y-5">
        {pending && <p role="status">Loading your order…</p>}
        {error && <><CatalogueError error={error} retry={reload} /><Link to="/dashboard" className="btn-secondary">View order history</Link></>}
        {order && (
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
            <header className={`${panel} text-center`}>
              <PaymentArt variant={shown.art} />
              <h1 className="mt-3 text-3xl font-extrabold">{shown.title}</h1>
              <p className="mt-3 break-all font-mono text-sm font-bold">{order.orderNumber}</p>
              <div className="mt-4 flex flex-wrap justify-center gap-3">
                <Link to={orderPath(order.orderNumber)} className="btn-primary">View order details</Link>
                <Link to="/meal-kits" className="btn-secondary">Continue shopping</Link>
              </div>
            </header>
            <div className={panel}><PurchasedItems order={order} /></div>
            <div className={`${panel} grid gap-5 sm:grid-cols-2`}>
              <DeliverySummary order={order} />
              <PaymentPanel order={order} onChanged={reload} />
            </div>
          </motion.div>
        )}
      </div>
    </div>
  );
}
