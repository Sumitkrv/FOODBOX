import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import { Banknote, ClipboardList, History, LayoutDashboard, LogOut, Truck, User } from "lucide-react";
import { useAuth } from "@/context/auth-context";

const links = [
  { to: "/delivery-agent", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/delivery-agent/assignments", label: "Assignments", icon: ClipboardList },
  { to: "/delivery-agent/history", label: "History", icon: History },
  { to: "/delivery-agent/cash-ledger", label: "Cash Ledger", icon: Banknote },
  { to: "/delivery-agent/profile", label: "Profile", icon: User },
];

export const agentCard = "rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900";

export default function DeliveryAgentLayout() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();

  async function logout() {
    await signOut();
    navigate("/", { replace: true });
  }

  return (
    <div className="min-h-screen bg-brand-cream pb-24 pt-20 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <div className="mx-auto max-w-5xl px-4">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-orange/15 text-brand-orange">
              <Truck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="font-extrabold">Delivery Partner Portal</p>
              <p className="text-xs text-gray-500">{user?.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Link to="/dashboard/security" className="text-xs font-semibold underline">Security</Link>
            <button type="button" onClick={logout} className="btn-secondary inline-flex min-h-10 items-center gap-1.5 px-3 text-xs">
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Sign out
            </button>
          </div>
        </header>

        <nav aria-label="Delivery partner sections" className="mb-6 flex gap-2 overflow-x-auto pb-1">
          {links.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) => `flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition ${isActive
                ? "border-brand-orange bg-brand-orange text-gray-950"
                : "border-gray-200 bg-white text-gray-700 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300"}`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>

        <main><Outlet /></main>
      </div>
    </div>
  );
}
