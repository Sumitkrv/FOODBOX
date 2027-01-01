import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, ChevronRight, Heart, Lock, MapPin, Package } from "lucide-react";
import PageHero from "@/components/ui/PageHero";
import { useAuth } from "@/context/auth-context";
import { privateGet } from "@/lib/auth-client";
import { priceText } from "@/lib/catalogue";
import { dayText } from "@/lib/delivery-labels";
import { billingModes, frequencies, subscriptionLabel, subscriptionStatuses, subscriptionTone } from "@/lib/subscription-labels";
import AddressBook from "@/components/account/AddressBook";
import WishlistPanel from "@/components/account/WishlistPanel";
import OrderHistory from "@/components/account/OrderHistory";

const tabs = [
  { id: "orders", label: "Order History", icon: Package, empty: "Your orders will appear here." },
  { id: "addresses", label: "Saved Addresses", icon: MapPin, empty: "You have no saved addresses yet." },
  { id: "wishlist", label: "Favourite Meals", icon: Heart },
  { id: "subscriptions", label: "Subscriptions", icon: CalendarDays, empty: "You have no meal-kit subscriptions yet." },
];

function SubscriptionsSummary() {
  const [result, setResult] = useState({ pending: true });
  useEffect(() => {
    const controller = new AbortController();
    privateGet("/subscriptions", { signal: controller.signal }).then(
      (items) => { if (!controller.signal.aborted) setResult({ items }); },
      (error) => { if (!controller.signal.aborted) setResult({ error: error.message }); },
    );
    return () => controller.abort();
  }, []);

  return (
    <motion.section
      initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -15 }}
      className="card-base overflow-hidden border border-gray-100 shadow-sm dark:border-gray-800"
      aria-labelledby="account-section"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-6 py-4 dark:border-gray-800">
        <h3 id="account-section" className="text-lg font-extrabold">Subscriptions</h3>
        <Link to="/account/subscriptions" className="text-sm font-semibold text-brand-orange hover:underline">Manage subscriptions →</Link>
      </div>
      {result.pending && <p className="px-6 py-5 text-sm" role="status">Loading subscriptions…</p>}
      {result.error && <p className="px-6 py-5 text-sm text-red-700 dark:text-red-300" role="alert">{result.error}</p>}
      {result.items?.length === 0 && (
        <div className="space-y-3 px-6 py-6 text-sm text-gray-600 dark:text-gray-300">
          <p>You have no meal-kit subscriptions yet.</p>
          <Link to="/build-your-box" className="btn-primary inline-flex px-5 py-2 text-sm">Build your box</Link>
        </div>
      )}
      {result.items?.length > 0 && (
        <ul className="divide-y divide-gray-100 dark:divide-gray-800">
          {result.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
              <div>
                <p className="font-bold">{item.planName} · {item.mealsPerBox} meals</p>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {subscriptionLabel(frequencies, item.frequency)} · {subscriptionLabel(billingModes, item.billingMode)}
                  {item.nextDelivery && ` · Next: ${dayText(item.nextDelivery.date)}`}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${subscriptionTone(item.status)}`}>{subscriptionLabel(subscriptionStatuses, item.status)}</span>
              <p className="font-extrabold text-brand-green dark:text-emerald-400">{priceText(item.amounts.totalMinor)}</p>
            </li>
          ))}
        </ul>
      )}
    </motion.section>
  );
}

export default function DashboardPage() {
  const { user } = useAuth();
  return <DashboardContent key={user.id} user={user} />;
}

function DashboardContent({ user }) {
  // The tab is in the address, so other pages can link to it and "Back" works.
  const [params, setParams] = useSearchParams();
  const active = tabs.find(({ id }) => id === params.get("tab")) ?? tabs[0];

  return (
    <div className="min-h-screen bg-brand-cream pb-20 dark:bg-gray-950 dark:text-gray-100">
      <PageHero title="My Dashboard" subtitle="Manage your orders, addresses, favourite meals and subscriptions." breadcrumbs={[{ label: "Dashboard" }]} />
      <div className="mx-auto max-w-7xl px-4 py-12 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            {user.imageUrl && <img src={user.imageUrl} alt="" referrerPolicy="no-referrer" className="h-14 w-14 rounded-full object-cover" />}
            <div className="min-w-0">
              <h2 className="text-2xl font-extrabold">Welcome back, {user.name}!</h2>
              <p className="mt-1 break-all text-sm text-gray-600 dark:text-gray-300">{user.email}</p>
            </div>
          </div>
          <Link to="/dashboard/security" className="btn-secondary px-5 py-2 text-sm font-semibold">
            <Lock className="h-4 w-4" /> Account security
          </Link>
        </div>
        <div className="mt-10 grid items-start gap-8 lg:grid-cols-4">
          <nav className="card-base divide-y divide-gray-100 overflow-hidden border border-gray-100 dark:divide-gray-800 dark:border-gray-800" aria-label="Account sections">
            {tabs.map((tab) => (
              <button
                key={tab.id} type="button" onClick={() => setParams(tab === tabs[0] ? {} : { tab: tab.id })} aria-pressed={active.id === tab.id}
                className={`flex w-full items-center gap-3 px-5 py-4 text-left text-sm font-semibold ${active.id === tab.id ? "bg-brand-green/10 dark:bg-emerald-500/15" : "hover:bg-gray-50 dark:hover:bg-gray-800"}`}
              >
                <tab.icon className="h-5 w-5" aria-hidden="true" />
                {tab.label}
                <ChevronRight className="ml-auto h-4 w-4" aria-hidden="true" />
              </button>
            ))}
          </nav>
          <div className="lg:col-span-3">
            <AnimatePresence mode="wait">
              <motion.div key={active.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {active.id === "orders" && <OrderHistory />}
                {active.id === "addresses" && <AddressBook />}
                {active.id === "wishlist" && <WishlistPanel />}
                {active.id === "subscriptions" && <SubscriptionsSummary />}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}
