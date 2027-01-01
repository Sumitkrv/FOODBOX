import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, CalendarDays, Heart, Package, ShoppingBag } from "lucide-react";
import {
  accountCard, AccountPageHeader, AccountStatCard, ErrorState, LoadingSkeleton, PaymentStatusBadge,
} from "@/components/account/AccountLayout";
import { useAuth } from "@/context/auth-context";
import { useCart } from "@/context/CartContext";
import { fetchDashboard } from "@/lib/account-api";
import { priceText } from "@/lib/catalogue";
import { closingText, dayText } from "@/lib/delivery-labels";
import { orderPath, orderTime } from "@/lib/orders";
import { cycleStatuses, subscriptionLabel, subscriptionTone } from "@/lib/subscription-labels";

export default function AccountOverviewPage() {
  const { user } = useAuth();
  const cart = useCart();

  const query = useQuery({
    queryKey: ["private", user.id, "dashboard"],
    queryFn: ({ signal }) => fetchDashboard(signal),
    staleTime: 15_000,
  });

  if (query.isPending) return <LoadingSkeleton lines={6} label="Loading your dashboard…" />;
  if (query.error) return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;

  const data = query.data;
  const created = data.profile.createdAt
    ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(new Date(data.profile.createdAt))
    : "Not recorded";

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title={`Welcome back, ${data.profile.name}`}
        subtitle={`Member since ${created} · ${data.profile.emailVerified ? "Email verified" : "Email not verified"}`}
        action={<Link to="/build-your-box" className="btn-primary px-5 py-2.5 text-sm">Build a meal box</Link>}
      />

      {/* Open checkout or payment exception banner */}
      {data.shopping.openCheckout && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="flex items-center gap-2 font-semibold">
            <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
            You have an open checkout worth {priceText(data.shopping.openCheckout.totalMinor)} (expires {closingText(data.shopping.openCheckout.expiresAt)} IST).
          </p>
          <Link to={`/checkout?session=${encodeURIComponent(data.shopping.openCheckout.id)}`} className="font-bold underline">Resume checkout →</Link>
        </div>
      )}

      {(data.payments.exceptions > 0 || data.payments.refundDueMinor > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          <p className="flex items-center gap-2 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {data.payments.exceptions > 0
              ? `${data.payments.exceptions} payment ${data.payments.exceptions === 1 ? "record needs" : "records need"} attention.`
              : `Refund due: ${priceText(data.payments.refundDueMinor)}.`}
          </p>
          <Link to="/account/payments" className="font-bold underline">View payments →</Link>
        </div>
      )}

      {/* Key metrics */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Account summary">
        <AccountStatCard label="Total orders" value={data.orders.total} hint={`${data.orders.active} active · ${data.orders.delivered} delivered`} to="/account/orders" />
        <AccountStatCard label="Active subscriptions" value={data.subscriptions.active} hint={`${data.subscriptions.pendingRenewals} pending renewal`} to="/account/subscriptions" />
        <AccountStatCard label="Wishlist" value={data.shopping.wishlistCount} hint={`Cart: ${cart.itemCount} ${cart.itemCount === 1 ? "item" : "items"}`} to="/account/wishlist" />
        <AccountStatCard label="Outstanding COD" value={priceText(data.payments.outstandingCodMinor)} hint={data.payments.pendingRefundMinor > 0 ? `Pending refund: ${priceText(data.payments.pendingRefundMinor)}` : `${data.payments.pendingVerification} pending verification`} to="/account/payments" />
      </section>

      <p className="text-[11px] text-gray-500 dark:text-gray-400">{data.orders.countingPolicy}</p>

      <div className="grid gap-6 xl:grid-cols-2">
        {/* Recent orders */}
        <section className={accountCard}>
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-extrabold"><Package className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Recent orders</h2>
            <Link to="/account/orders" className="inline-flex items-center gap-1 text-xs font-bold text-brand-orange hover:underline">View all <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
          </div>
          {data.orders.upcomingDelivery && (
            <div className="mb-4 rounded-2xl bg-emerald-50 p-3 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
              Upcoming delivery: <strong>{dayText(data.orders.upcomingDelivery.date)}</strong> ({data.orders.upcomingDelivery.label}) · Order{" "}
              <Link to={`/account/orders/${encodeURIComponent(data.orders.upcomingDelivery.orderNumber)}`} className="font-bold underline">{data.orders.upcomingDelivery.orderNumber}</Link>
            </div>
          )}
          {data.orders.recent.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">No orders yet. Explore our meal kits or weekly menu to get started.</p>
          ) : (
            <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
              {data.orders.recent.map((order) => (
                <li key={order.orderNumber} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <Link to={orderPath(order.orderNumber).replace("/dashboard/orders/", "/account/orders/")} className="font-bold hover:underline">{order.orderNumber}</Link>
                    <p className="text-xs text-gray-500">
                      {orderTime(order.createdAt)} · {order.status.replaceAll("_", " ")}
                      {order.fromSubscription && " · Subscription box"}
                    </p>
                  </div>
                  <span className="font-bold tabular-nums">{priceText(order.totalMinor)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Upcoming subscription cycles */}
        <section className={accountCard}>
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-lg font-extrabold"><CalendarDays className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Upcoming subscription cycles</h2>
            <Link to="/account/subscriptions" className="inline-flex items-center gap-1 text-xs font-bold text-brand-orange hover:underline">Manage <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>
          </div>
          {data.subscriptions.nextExpectedPayment && (
            <p className="mb-4 rounded-2xl bg-sky-50 p-3 text-xs text-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
              Next automatic charge: <strong>{priceText(data.subscriptions.nextExpectedPayment.amountMinor)}</strong> around <strong>{closingText(data.subscriptions.nextExpectedPayment.at)} IST</strong>
            </p>
          )}
          {data.subscriptions.upcomingCycles.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">No upcoming subscription cycles scheduled.</p>
          ) : (
            <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
              {data.subscriptions.upcomingCycles.map((cycle) => (
                <li key={cycle.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div>
                    <Link to={`/account/subscriptions?id=${encodeURIComponent(cycle.subscriptionId)}`} className="font-bold hover:underline">{dayText(cycle.date)}</Link>
                    {cycle.deadline && <p className="text-xs text-gray-500">Deadline: {closingText(cycle.deadline)} IST</p>}
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${subscriptionTone(cycle.status)}`}>
                    {subscriptionLabel(cycleStatuses, cycle.status)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent verified payments */}
      <section className={accountCard}>
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="text-lg font-extrabold">Recent verified payments</h2>
          <Link to="/account/payments" className="text-xs font-bold text-brand-orange hover:underline">Payment history →</Link>
        </div>
        {data.payments.recentVerified.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">No verified payments recorded yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
            {data.payments.recentVerified.map((payment, idx) => (
              <li key={`${payment.orderNumber}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <Link to={`/account/orders/${encodeURIComponent(payment.orderNumber)}`} className="font-bold hover:underline">{payment.orderNumber}</Link>
                  <p className="text-xs text-gray-500">{payment.method === "cod" ? "Cash on delivery" : "Online"}{payment.reference ? ` · ${payment.reference}` : ""}</p>
                </div>
                <div className="flex items-center gap-3">
                  <PaymentStatusBadge status={payment.status} />
                  <span className="font-bold tabular-nums">{priceText(payment.capturedMinor)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Quick links */}
      <div className="flex flex-wrap gap-3 text-sm">
        <Link to="/weekly-menu" className="btn-secondary px-4 py-2">Weekly Menu</Link>
        <Link to="/account/wishlist" className="btn-secondary inline-flex items-center gap-1.5 px-4 py-2"><Heart className="h-4 w-4" aria-hidden="true" /> Wishlist</Link>
        <Link to="/account/addresses" className="btn-secondary px-4 py-2">Saved Addresses</Link>
        <Link to="/account/preferences" className="btn-secondary px-4 py-2">Meal Preferences</Link>
      </div>
    </div>
  );
}
