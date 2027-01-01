import { useEffect, useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import {
  AlertTriangle, Banknote, BarChart3, Bell, BookOpen, Box, CalendarDays, Carrot, ChefHat, CirclePlus, CreditCard, Factory,
  FileSpreadsheet, History, LayoutDashboard, LifeBuoy, MapPinned, Package, Repeat, Settings, ShieldCheck, ShoppingBag,
  Star, Tags, TicketPercent, TrendingUp, Truck, UserCheck, Users, UtensilsCrossed,
} from "lucide-react";
import { fetchAdminMe } from "@/lib/admin-api";
import { staffProfileLabels } from "@/lib/admin-labels";

const navGroups = [
  {
    label: "Operations",
    items: [
      { to: "/admin", label: "Overview", icon: LayoutDashboard, perm: "dashboard.read" },
      { to: "/admin/exceptions", label: "Exceptions", icon: AlertTriangle, perm: "dashboard.read" },
      { to: "/admin/orders", label: "Orders", icon: ShoppingBag, perm: "orders.read" },
      { to: "/admin/dispatch", label: "Dispatch", icon: Truck, perm: "delivery.read" },
      { to: "/admin/delivery-agents", label: "Delivery Agents", icon: UserCheck, perm: "delivery.read" },
      { to: "/admin/cash-handovers", label: "Cash Handovers", icon: Banknote, perm: "delivery.read" },
    ],
  },
  {
    label: "Catalogue & Stock",
    items: [
      { to: "/admin/products", label: "Products", icon: UtensilsCrossed, perm: "catalogue.read" },
      { to: "/admin/categories", label: "Categories", icon: Tags, perm: "catalogue.read" },
      { to: "/admin/recipes", label: "Recipes", icon: ChefHat, perm: "catalogue.read" },
      { to: "/admin/ingredients", label: "Ingredients", icon: Carrot, perm: "catalogue.read" },
      { to: "/admin/add-ons", label: "Add-ons", icon: CirclePlus, perm: "catalogue.read" },
      { to: "/admin/inventory", label: "Inventory", icon: Package, perm: "inventory.read" },
      { to: "/admin/suppliers", label: "Suppliers", icon: Factory, perm: "catalogue.read" },
      { to: "/admin/reviews", label: "Reviews", icon: Star, perm: "catalogue.read" },
    ],
  },
  {
    label: "Menus & Growth",
    items: [
      { to: "/admin/weekly-menus", label: "Weekly Menus", icon: CalendarDays, perm: "subscriptions.read" },
      { to: "/admin/box-plans", label: "Box Plans", icon: Box, perm: "subscriptions.read" },
      { to: "/admin/subscriptions", label: "Subscriptions", icon: Repeat, perm: "subscriptions.read" },
      { to: "/admin/subscriptions/forecast", label: "Forecast", icon: TrendingUp, perm: "subscriptions.read" },
      { to: "/admin/coupons", label: "Coupons", icon: TicketPercent, perm: "coupons.read" },
    ],
  },
  {
    label: "Customers & Finance",
    items: [
      { to: "/admin/users", label: "Customers", icon: Users, perm: "customers.read" },
      { to: "/admin/support", label: "Support", icon: LifeBuoy, perm: "support.read" },
      { to: "/admin/help", label: "Help Center", icon: BookOpen, perm: "help.read" },
      { to: "/admin/notifications", label: "Notifications", icon: Bell, perm: "notifications.read" },
      { to: "/admin/payments", label: "Payments", icon: CreditCard, perm: "payments.read" },
      { to: "/admin/analytics", label: "Analytics", icon: BarChart3, perm: "analytics.read" },
      { to: "/admin/reports", label: "Reports", icon: FileSpreadsheet, perm: "reports.read" },
    ],
  },
  {
    label: "Administration",
    items: [
      { to: "/admin/delivery-zones", label: "Delivery Areas", icon: MapPinned, perm: "delivery.read" },
      { to: "/admin/delivery-slots", label: "Delivery Slots", icon: Truck, perm: "delivery.read" },
      { to: "/admin/staff", label: "Staff", icon: ShieldCheck, perm: "staff.read" },
      { to: "/admin/audit", label: "Audit Log", icon: History, perm: "audit.read" },
      { to: "/admin/settings", label: "Settings", icon: Settings, perm: "settings.read" },
    ],
  },
];

export default function AdminLayout() {
  const [staff, setStaff] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchAdminMe(controller.signal).then(
      (data) => { if (!controller.signal.aborted) setStaff(data); },
      () => {},
    );
    return () => controller.abort();
  }, []);

  const granted = staff ? new Set(staff.permissions) : null;
  const visibleGroups = navGroups
    .map((group) => ({ ...group, items: group.items.filter((item) => !granted || granted.has(item.perm)) }))
    .filter((group) => group.items.length > 0);
  const flatItems = visibleGroups.flatMap((group) => group.items);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="flex">
        <aside className="fixed bottom-0 left-0 top-0 z-40 hidden w-60 flex-col border-r border-slate-800 bg-slate-900 lg:flex">
          <div className="border-b border-slate-800 p-4">
            <Link to="/" className="text-lg font-bold">
              FOOD<span className="text-brand-orange">BOX</span>
            </Link>
            <p className="mt-1 text-xs text-slate-400">
              {staff?.profile ? staffProfileLabels[staff.profile] ?? staff.profile : "Admin Console"}
            </p>
          </div>
          <nav aria-label="Admin sections" className="flex-1 space-y-5 overflow-y-auto p-3">
            {visibleGroups.map((group) => (
              <div key={group.label}>
                <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group.label}</p>
                <div className="space-y-0.5">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === "/admin"}
                      className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition hover:bg-slate-800 hover:text-white ${isActive ? "bg-slate-800 font-medium text-white" : "text-slate-300"}`}
                    >
                      <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {item.label}
                    </NavLink>
                  ))}
                </div>
              </div>
            ))}
          </nav>
        </aside>
        <div className="min-h-screen min-w-0 flex-1 lg:pl-60">
          <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-900/95 px-4 py-3.5 backdrop-blur">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-base font-semibold sm:text-lg">Operations Control Panel</p>
              <div className="flex items-center gap-4 text-sm text-brand-orange">
                <Link to="/dashboard/security" className="hover:underline">Account security</Link>
                <Link to="/" className="hover:underline">View Site</Link>
              </div>
            </div>
          </header>
          <nav aria-label="Admin sections mobile" className="flex gap-2 overflow-x-auto border-b border-slate-800 px-4 py-2.5 lg:hidden">
            {flatItems.map(({ to, label }) => (
              <NavLink
                key={to}
                to={to}
                end={to === "/admin"}
                className={({ isActive }) => `shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium ${isActive ? "bg-brand-orange text-slate-950" : "bg-slate-800 text-slate-200"}`}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          <main className="p-4 lg:p-8">
            <Outlet context={{ staff }} />
          </main>
        </div>
      </div>
    </div>
  );
}
