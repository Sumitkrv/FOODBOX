import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Bell, CalendarDays, CreditCard, Heart, LayoutDashboard, LifeBuoy, Lock, LogOut, MapPin, Package, Shield,
  SlidersHorizontal, Star, User,
} from "lucide-react";
import { useAuth } from "@/context/auth-context";
import { orderLabel } from "@/lib/order-labels";

const navItems = [
  { to: "/account", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/account/profile", label: "Profile", icon: User },
  { to: "/account/orders", label: "Orders", icon: Package },
  { to: "/account/subscriptions", label: "Subscriptions", icon: CalendarDays },
  { to: "/account/wishlist", label: "Wishlist", icon: Heart },
  { to: "/account/addresses", label: "Addresses", icon: MapPin },
  { to: "/account/payments", label: "Payments", icon: CreditCard },
  { to: "/account/reviews", label: "Reviews", icon: Star },
  { to: "/account/notifications", label: "Notifications", icon: Bell },
  { to: "/account/support", label: "Support", icon: LifeBuoy },
  { to: "/account/preferences", label: "Preferences", icon: SlidersHorizontal },
  { to: "/account/security", label: "Security", icon: Lock },
  { to: "/account/privacy", label: "Privacy", icon: Shield },
];

export const accountCard = "rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-6";

export function AccountPageHeader({ title, subtitle, action }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function AccountStatCard({ label, value, hint, to }) {
  const body = (
    <>
      <p className="text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">{label}</p>
      <p className="mt-1.5 text-2xl font-extrabold text-gray-900 dark:text-white">{value}</p>
      {hint && <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{hint}</p>}
    </>
  );
  if (to) {
    return (
      <Link to={to} className="block rounded-2xl border border-gray-200 bg-white p-4 shadow-sm transition hover:border-brand-orange dark:border-gray-800 dark:bg-gray-900">
        {body}
      </Link>
    );
  }
  return <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-gray-900">{body}</div>;
}

export function PaymentStatusBadge({ status }) {
  const tone = ["captured", "collected"].includes(status)
    ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200"
    : ["authorized", "pending_payment", "pending_collection", "pending", "refund_pending"].includes(status)
      ? "bg-amber-100 text-amber-950 dark:bg-amber-950/70 dark:text-amber-200"
      : ["failed", "reconciliation_required"].includes(status)
        ? "bg-red-100 text-red-900 dark:bg-red-950/70 dark:text-red-200"
        : "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300";
  return <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>{orderLabel(status)}</span>;
}

export function LoadingSkeleton({ lines = 3, label = "Loading…" }) {
  return (
    <div role="status" aria-label={label} className={`${accountCard} space-y-3`}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="h-5 animate-pulse rounded-lg bg-gray-200 dark:bg-gray-800" />
      ))}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className={`${accountCard} space-y-3 text-center`}>
      {Icon && <Icon className="mx-auto h-9 w-9 text-gray-400" aria-hidden="true" />}
      <h2 className="text-lg font-extrabold">{title}</h2>
      {description && <p className="mx-auto max-w-md text-sm text-gray-600 dark:text-gray-300">{description}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div role="alert" className={`${accountCard} space-y-3 border-red-200 bg-red-50/70 text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-200`}>
      <p className="text-sm font-semibold">{message}</p>
      {onRetry && <button type="button" onClick={onRetry} className="btn-secondary px-4 py-2 text-xs">Try again</button>}
    </div>
  );
}

function initialsOf(name = "") {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "FB";
}

export default function AccountLayout() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  async function handleLogout() {
    await signOut();
    navigate("/", { replace: true });
  }

  return (
    <div className="min-h-screen bg-brand-cream pb-20 pt-24 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <div className="mx-auto max-w-7xl px-4 lg:px-8">
        {/* Account header */}
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900">
          <div className="flex min-w-0 items-center gap-4">
            {user?.imageUrl ? (
              <img src={user.imageUrl} alt="" referrerPolicy="no-referrer" className="h-12 w-12 rounded-full object-cover" />
            ) : (
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-orange/20 text-base font-extrabold text-brand-orange" aria-hidden="true">
                {initialsOf(user?.name)}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-lg font-extrabold">{user?.name}</p>
              <p className="flex flex-wrap items-center gap-2 truncate text-xs text-gray-600 dark:text-gray-300">
                <span>{user?.email}</span>
                <span className={`rounded-full px-2 py-0.5 font-bold ${user?.emailVerified ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200" : "bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-200"}`}>
                  {user?.emailVerified ? "Verified" : "Unverified"}
                </span>
              </p>
            </div>
          </div>
          <button type="button" onClick={handleLogout} className="btn-secondary inline-flex min-h-10 items-center gap-2 px-4 text-sm">
            <LogOut className="h-4 w-4" aria-hidden="true" /> Sign out
          </button>
        </header>

        {/* Mobile navigation */}
        <nav aria-label="Account navigation" className="mb-6 flex gap-2 overflow-x-auto pb-2 lg:hidden">
          {navItems.map(({ to, label, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `shrink-0 rounded-full border px-4 py-2 text-xs font-semibold transition ${isActive
                ? "border-brand-orange bg-brand-orange text-gray-950"
                : "border-gray-200 bg-white text-gray-700 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300"}`}
            >
              {label}
            </NavLink>
          ))}
        </nav>

        <div className="grid items-start gap-6 lg:grid-cols-[240px_1fr]">
          {/* Desktop sidebar */}
          <aside className="hidden lg:sticky lg:top-24 lg:block">
            <nav aria-label="Account navigation" className="overflow-hidden rounded-3xl border border-gray-200 bg-white p-2 shadow-sm dark:border-gray-800 dark:bg-gray-900">
              {navItems.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) => `flex items-center gap-3 rounded-2xl px-4 py-3 text-sm font-semibold transition ${isActive
                    ? "bg-brand-orange/15 text-gray-950 dark:text-white"
                    : "text-gray-600 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-800"}`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {label}
                </NavLink>
              ))}
            </nav>
          </aside>

          <main className="min-w-0">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
