import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { DeliverySummary, OrderBadge, OrderTimeline } from "@/components/account/OrderSummary";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import PageHero from "@/components/ui/PageHero";
import { orderPath, useLiveOrder } from "@/lib/orders";

const referencePattern = /^FBX-[A-F0-9]{32}$/;

function OrderLookup({ reference, onSearch }) {
  return (
    <form className="card-base space-y-3 p-5 sm:p-6" onSubmit={(event) => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get("reference").trim().toUpperCase();
      onSearch(value);
    }}>
      <label className="block text-sm font-bold">Order reference
        <input name="reference" required minLength={36} maxLength={36} autoComplete="off" defaultValue={reference}
          className="mt-2 w-full rounded-xl border border-gray-300 bg-transparent p-3 font-mono dark:border-gray-700" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary">Track order</button>
        <Link to="/dashboard" className="text-sm font-bold text-cta">Find it in order history</Link>
      </div>
    </form>
  );
}

export default function TrackPage() {
  const [search, setSearch] = useSearchParams();
  const reference = search.get("order")?.trim().toUpperCase() ?? "";
  const valid = referencePattern.test(reference);
  const { data: order, pending, error, reload } = useLiveOrder(valid ? `/orders/${reference}/timeline` : null);
  return (
    <div className="min-h-screen bg-brand-cream pb-20 dark:bg-gray-950 dark:text-gray-100">
      <PageHero title="Track your order" subtitle="Follow your meal kit from the kitchen to your door." breadcrumbs={[{ label: "Track order" }]} />
      <motion.div className="mx-auto max-w-4xl space-y-5 px-4 pt-8 sm:px-8" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
        <OrderLookup key={reference} reference={reference} onSearch={(order) => setSearch({ order })} />
        {reference && !valid && <p role="alert" className="text-sm text-red-700 dark:text-red-300">Enter the full order reference from your confirmation.</p>}
        {pending && <p role="status">Checking your order…</p>}
        {error && <CatalogueError error={error} retry={reload} />}
        {order && (
          <div className="card-base space-y-6 p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="min-w-0 break-all font-mono text-sm font-bold">{order.orderNumber}</p>
              <OrderBadge status={order.status} />
            </div>
            <OrderTimeline order={order} />
            {(order.delivery || order.address) && <DeliverySummary order={order} />}
            <Link to={orderPath(order.orderNumber)} className="btn-secondary">View order details</Link>
          </div>
        )}
      </motion.div>
    </div>
  );
}
