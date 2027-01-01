import { useState } from "react";
import { Link } from "react-router-dom";
import { OrderBadge } from "@/components/account/OrderSummary";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { actionLabels, itemSummary, orderLabel, orderStatuses, orderTime, paymentLabel, paymentStates } from "@/lib/orders";

const filters = { q: "", status: "", paymentStatus: "", deliveryDate: "", from: "", to: "", sort: "newest", page: 1 };
const field = "mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-slate-100";
const names = ["q", "status", "paymentStatus", "deliveryDate", "from", "to", "sort"];
const sorts = [["newest", "Newest first"], ["oldest", "Oldest first"], ["delivery", "Earliest delivery"]];

export default function AdminOrdersPage() {
  const [applied, setApplied] = useState(filters);
  const query = new URLSearchParams(Object.entries(applied).filter(([, value]) => value !== ""));
  const { data, pending, error, meta, reload } = useCatalogue(`/admin/orders?${query}`, { privateAccess: true, live: true });
  return (
    <section className="min-w-0 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-6">
      <h1 className="text-xl font-semibold">Orders</h1>
      <form aria-label="Find orders" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        setApplied({ ...Object.fromEntries(names.map((name) => [name, values.get(name).trim()])), page: 1 });
      }}>
        <label className="min-w-0 text-sm sm:col-span-2">Reference, email, phone, or name
          <input name="q" type="search" minLength={2} maxLength={254} className={field} />
        </label>
        <label className="text-sm">Fulfillment status
          <select name="status" className={field}>
            <option value="">Any status</option>
            {orderStatuses.map((status) => <option key={status} value={status}>{orderLabel(status)}</option>)}
          </select>
        </label>
        <label className="text-sm">Payment status
          <select name="paymentStatus" className={field}>
            <option value="">Any status</option>
            {paymentStates.map((status) => <option key={status} value={status}>{orderLabel(status)}</option>)}
          </select>
        </label>
        <label className="text-sm">Delivery date<input name="deliveryDate" type="date" className={field} /></label>
        <label className="text-sm">Ordered from<input name="from" type="date" className={field} /></label>
        <label className="text-sm">Ordered until<input name="to" type="date" className={field} /></label>
        <label className="text-sm">Sort
          <select name="sort" className={field}>{sorts.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </label>
        <div className="flex flex-wrap items-end gap-2 sm:col-span-2 xl:col-span-4">
          <button type="submit" className="btn-primary">Search</button>
          <button type="reset" className="rounded-lg border border-slate-700 px-3 py-2 text-sm" onClick={() => setApplied(filters)}>Reset</button>
          <button type="button" className="rounded-lg border border-slate-700 px-3 py-2 text-sm" onClick={reload}>Refresh</button>
        </div>
      </form>
      {pending && <p role="status" className="text-sm">Loading orders…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {data?.length === 0 && <p className="text-sm text-slate-300">No orders match the selected filters.</p>}
      {data?.length > 0 && <ul aria-label="Orders" className="space-y-3">
        {data.map((order) => (
          <li key={order._id} className="grid min-w-0 items-start gap-3 rounded-xl border border-slate-800 p-4 text-sm md:grid-cols-[2fr_1.5fr_1fr]">
            <div className="min-w-0 break-words">
              <Link className="break-all font-mono font-bold text-brand-orange hover:underline" to={`/admin/orders/${order.orderNumber}`}>{order.orderNumber}</Link>
              <p className="mt-1 text-slate-300">Ordered {orderTime(order.createdAt)}</p>
              <p className="mt-1">{order.customer?.name ?? "Customer unavailable"}</p>
              {order.customer?.email && <p className="text-slate-300">{order.customer.email}</p>}
            </div>
            <div className="min-w-0 space-y-1 break-words">
              <p>{itemSummary(order.items)}</p>
              {order.delivery && <p className="text-slate-300">Delivery {orderTime(order.delivery.startsAt)}</p>}
              {order.actions.length > 0 && <p className="text-slate-300">Next: {order.actions.map((action) => actionLabels[action]).join(", ")}</p>}
            </div>
            <div className="space-y-1">
              <OrderBadge status={order.status} staff />
              <p className="font-bold">{priceText(order.pricing.totalMinor)}</p>
              <p className="text-slate-300">{orderLabel(order.paymentMethod)} · {paymentLabel(order.payment)}</p>
            </div>
          </li>
        ))}
      </ul>}
      {(applied.page > 1 || meta?.hasMore) && <nav aria-label="Order pages" className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" disabled={applied.page === 1 || pending} className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-45" onClick={() => setApplied({ ...applied, page: applied.page - 1 })}>Previous</button>
        <span>Page {applied.page}</span>
        <button type="button" disabled={!meta?.hasMore || pending} className="rounded-lg border border-slate-700 px-3 py-2 disabled:opacity-45" onClick={() => setApplied({ ...applied, page: applied.page + 1 })}>Next</button>
      </nav>}
    </section>
  );
}
