import { useState } from "react";
import { Link } from "react-router-dom";
import { OrderBadge } from "@/components/account/OrderSummary";
import ReorderResult from "@/components/account/ReorderResult";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { useCart } from "@/context/CartContext";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { itemSummary, orderPath, orderTime, orderViews, paymentLabel } from "@/lib/orders";

const emptyText = { all: "Your orders will appear here.", active: "You have no active orders.", delivered: "You have no delivered orders.", cancelled: "You have no cancelled orders." };

export default function OrderHistory() {
  const [view, setView] = useState("all");
  const [page, setPage] = useState(1);
  const { data, meta, error, pending, reload } = useCatalogue(`/orders?page=${page}&limit=10&view=${view}`, { privateAccess: true, live: true });
  const cart = useCart();
  const [reorder, setReorder] = useState({});

  async function again(number) {
    setReorder({ number, pending: true });
    try {
      setReorder({ number, result: await cart.reorder(number) });
    } catch (failure) {
      setReorder({ number, error: failure });
    }
  }

  return (
    <section className="card-base overflow-hidden" aria-labelledby="order-history">
      <h3 id="order-history" className="border-b border-gray-100 px-5 py-4 text-lg font-extrabold dark:border-gray-800">Order History</h3>
      <div role="group" aria-label="Show orders" className="flex flex-wrap gap-2 border-b border-gray-100 p-4 dark:border-gray-800">
        {orderViews.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => { setView(id); setPage(1); }}
            className={`min-h-11 rounded-full px-4 text-sm font-semibold ${view === id ? "bg-cta text-white" : "bg-gray-100 dark:bg-gray-800"}`}>{label}</button>
        ))}
      </div>
      {pending && <p role="status" className="p-5 text-sm">Loading order history…</p>}
      {error && <div className="p-5"><CatalogueError error={error} retry={reload} /></div>}
      {data?.length === 0 && <p className="p-5 text-sm">{emptyText[view]}</p>}
      {data?.length > 0 && (
        <ul aria-label="Orders" className="divide-y divide-gray-100 dark:divide-gray-800">
          {data.map((order) => (
            <li key={order._id} className="space-y-2 p-5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <Link to={orderPath(order.orderNumber)} className="break-all font-bold hover:underline">{order.orderNumber}</Link>
                <OrderBadge status={order.status} />
              </div>
              <p className="break-words">{itemSummary(order.items)}</p>
              <div className="flex flex-wrap justify-between gap-2 opacity-80">
                <span>Ordered {orderTime(order.createdAt)}</span><span>{paymentLabel(order.payment)} · {priceText(order.pricing.totalMinor)}</span>
              </div>
              {order.delivery && <p className="opacity-80">Delivery {orderTime(order.delivery.startsAt)}</p>}
              <div className="flex flex-wrap items-center gap-x-4 font-semibold text-cta">
                <Link to={orderPath(order.orderNumber)} className="inline-flex min-h-11 items-center">View details</Link>
                <Link to={`/track?order=${order.orderNumber}`} className="inline-flex min-h-11 items-center">Track order</Link>
                <button type="button" className="min-h-11 font-semibold disabled:opacity-50" disabled={reorder.pending || cart.busy} onClick={() => again(order.orderNumber)}>
                  {reorder.pending && reorder.number === order.orderNumber ? "Checking items…" : "Reorder"}
                </button>
                {order.canCancel && <Link to={`${orderPath(order.orderNumber)}?cancel=1`} className="inline-flex min-h-11 items-center text-red-700 dark:text-red-300">Cancel order</Link>}
              </div>
              {reorder.number === order.orderNumber && reorder.error && <p role="alert" className="text-red-700 dark:text-red-300">{reorder.error.message}</p>}
              {reorder.number === order.orderNumber && reorder.result && <ReorderResult result={reorder.result} />}
            </li>
          ))}
        </ul>
      )}
      {(page > 1 || meta?.hasMore) && <nav aria-label="Order history pages" className="flex flex-wrap items-center gap-3 border-t border-gray-100 p-4 dark:border-gray-800">
        <button type="button" className="btn-secondary disabled:opacity-45" disabled={page === 1 || pending} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="text-sm">Page {page}</span>
        <button type="button" className="btn-secondary disabled:opacity-45" disabled={!meta?.hasMore || pending} onClick={() => setPage(page + 1)}>Next</button>
      </nav>}
    </section>
  );
}
