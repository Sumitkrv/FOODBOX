import { Link, useParams } from "react-router-dom";
import { DeliverySummary, OrderBadge, OrderTimeline, PaymentSummary, PurchasedItems } from "@/components/account/OrderSummary";
import OrderActions from "@/components/admin/OrderActions";
import OrderIngredients from "@/components/admin/OrderIngredients";
import { secondary } from "@/components/admin/styles";
import DocumentButton from "@/components/payments/DocumentButton";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { orderLabel, orderTime } from "@/lib/orders";

const panel = "rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5";

/** The same rule as the API: a receipt once money arrived, else a summary of a cash order. */
function DocumentLink({ order, path }) {
  const kind = order.payment?.capturedMinor > 0 ? "payment_receipt"
    : order.payment?.method === "cod" && ["pending", "pending_collection"].includes(order.payment.status) && order.status !== "cancelled" ? "order_summary" : null;
  if (!kind) return null;
  return <DocumentButton path={`${path}/invoice`} orderNumber={order.orderNumber} document={{ kind, label: kind === "payment_receipt" ? "Payment receipt" : "Order summary" }} className={secondary} />;
}

export default function AdminOrderDetailsPage() {
  const { number } = useParams();
  return <AdminOrder key={number} number={number} />;
}

function AdminOrder({ number }) {
  const path = `/admin/orders/${encodeURIComponent(number)}`;
  const { data: order, error, pending, reload } = useCatalogue(path, { privateAccess: true, live: true });
  return (
    <div className="space-y-4">
      <Link to="/admin/orders" className="text-sm font-semibold text-brand-orange hover:underline">Back to orders</Link>
      {pending && <p role="status">Loading order…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {order && <>
        <header className={`${panel} flex flex-wrap items-start justify-between gap-3`}>
          <div className="min-w-0">
            <h2 className="break-all text-lg font-bold">{order.orderNumber}</h2>
            <p className="mt-1 text-sm text-slate-300">Placed {orderTime(order.createdAt)}</p>
          </div>
          <OrderBadge status={order.status} staff />
        </header>
        {order.exception && <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
          <p className="font-bold">Fulfillment is stopped since {orderTime(order.exception.at)}.</p>
          <p className="break-words">{order.exception.message}</p>
          <p>It stopped while {orderLabel(order.exception.from).toLowerCase()}. Resume it, use other stock, or cancel it.</p>
        </div>}
        <div className="grid items-start gap-4 xl:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <section className={`${panel} space-y-1 break-words text-sm`}>
              <h2 className="text-xl font-extrabold">Customer</h2>
              <p>{order.customer?.name ?? "Customer unavailable"}</p>
              {order.customer?.email && <p className="text-slate-300">{order.customer.email}</p>}
            </section>
            <div className={panel}><DeliverySummary order={order} /></div>
            <div className={panel}><PurchasedItems order={order} staff /></div>
            {order.ingredients && <div className={panel}><OrderIngredients record={order.ingredients} /></div>}
          </div>
          <div className="min-w-0 space-y-4">
            <section aria-label="Fulfillment actions" className={panel}>
              <OrderActions order={order} path={path} onChanged={reload} />
            </section>
            <div className={panel}><OrderTimeline order={order} staff /></div>
            <div className={`${panel} space-y-3`}>
              <PaymentSummary order={order} />
              <div className="flex flex-wrap items-start gap-2">
                {order.paymentId && <Link className={secondary} to={`/admin/payments/${order.paymentId}`}>Open the payment record</Link>}
                <DocumentLink order={order} path={path} />
              </div>
              {order.payments.length > 1 && <ul aria-label="Payment attempts" className="space-y-1 text-sm">
                {order.payments.map((payment, index) => <li key={index}>{orderLabel(payment.method)} · {orderLabel(payment.status)} · {priceText(payment.amountMinor)}</li>)}
              </ul>}
            </div>
          </div>
        </div>
      </>}
    </div>
  );
}
