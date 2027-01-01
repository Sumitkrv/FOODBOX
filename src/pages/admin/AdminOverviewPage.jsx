import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle, Banknote, CreditCard, Package, Repeat, ShoppingBag, Truck, Users, Wallet,
} from "lucide-react";
import {
  adminCard, AdminPageHeader, DashboardMetricCard, DateRangeFilter, ErrorState, LoadingSkeleton, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import ReportUnavailable from "@/components/admin/ReportUnavailable";
import { fetchAdminDashboard } from "@/lib/admin-api";
import { exceptionPriorityLabels, exceptionTypeLabels } from "@/lib/admin-labels";
import { priceText } from "@/lib/catalogue";

const fmtMoney = (v) => (v === null || v === undefined ? "N/A" : priceText(v));
const priorityTone = (p) => (p === "high" ? "red" : p === "medium" ? "amber" : "slate");

export default function AdminOverviewPage() {
  const [range, setRange] = useState({ preset: "30d", from: "", to: "" });
  const [state, setState] = useState({ pending: true });

  const load = useCallback((signal) => {
    const params = { preset: range.preset, ...(range.preset === "custom" && range.from && range.to ? { from: range.from, to: range.to } : {}) };
    fetchAdminDashboard(params, signal).then(
      (data) => { if (!signal?.aborted) setState({ data }); },
      (error) => { if (!signal?.aborted) setState({ error: error.message }); },
    );
  }, [range]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  const data = state.data;
  const m = data?.metrics;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Executive Overview"
        subtitle={data ? `Reporting window: ${data.period.from} to ${data.period.to} (${data.period.timeZone}) · Prior comparable: ${data.period.previousFrom} to ${data.period.previousTo}` : "Server-derived operational and financial figures"}
        action={<DateRangeFilter {...range} onChange={setRange} />}
      />

      {state.pending && <LoadingSkeleton rows={4} label="Loading dashboard metrics…" />}
      {state.error && <ErrorState message={state.error} onRetry={() => load()} />}

      {m && (
        <>
          <section aria-label="Order and revenue metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DashboardMetricCard label="Confirmed orders" value={m.confirmedOrders.value} delta={m.confirmedOrders.changePct} icon={ShoppingBag} />
            <DashboardMetricCard label="Accepted order value" value={fmtMoney(m.acceptedOrderValueMinor.value)} delta={m.acceptedOrderValueMinor.changePct} subtitle="Excludes unpaid drafts" icon={Banknote} />
            <DashboardMetricCard label="Net collections" value={fmtMoney(m.netCollectionsMinor.value)} delta={m.netCollectionsMinor.changePct} tone={m.netCollectionsMinor.value < 0 ? "bad" : "good"} subtitle="Gross minus processed refunds" icon={Wallet} />
            <DashboardMetricCard label="Average order value" value={fmtMoney(m.averageOrderValueMinor.value)} delta={m.averageOrderValueMinor.changePct} subtitle="Confirmed cohort" icon={CreditCard} />
          </section>

          <section aria-label="Collections and operational metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DashboardMetricCard label="Gross collections" value={fmtMoney(m.grossCollectionsMinor.value)} delta={m.grossCollectionsMinor.changePct} subtitle="Online captures + COD receipts" />
            <DashboardMetricCard label="Processed refunds" value={fmtMoney(m.processedRefundsMinor.value)} delta={m.processedRefundsMinor.changePct} subtitle="By processedAt date" />
            <DashboardMetricCard label="Outstanding COD" value={fmtMoney(m.outstandingCodMinor.value)} tone={m.outstandingCodMinor.value > 0 ? "warn" : "neutral"} subtitle={`${m.outstandingCodMinor.count} unpaid orders`} />
            <DashboardMetricCard label="Unreconciled cash" value={fmtMoney(m.unreconciledCashMinor.value)} tone={m.unreconciledCashMinor.value > 0 ? "warn" : "neutral"} subtitle={`${m.unreconciledCashMinor.count} receipts in custody`} />
          </section>

          <section aria-label="Fulfillment and customer metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <DashboardMetricCard label="Active orders" value={m.activeOrders.value} icon={ShoppingBag} />
            <DashboardMetricCard label="Awaiting dispatch" value={m.awaitingDispatch.value} tone={m.awaitingDispatch.value > 0 ? "warn" : "neutral"} icon={Truck} />
            <DashboardMetricCard label="Purchasing customers" value={m.activePurchasingCustomers.value} delta={m.activePurchasingCustomers.changePct} icon={Users} />
            <DashboardMetricCard label="Active subscriptions" value={m.activeSubscriptions.value} subtitle={`${m.upcomingSubscriptionCycles.value} upcoming cycles`} icon={Repeat} />
            <DashboardMetricCard label="Low / out-of-stock" value={m.lowStockIngredients.value} tone={m.lowStockIngredients.value > 0 ? "warn" : "good"} icon={Package} />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className={adminCard}>
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-semibold text-white">
                  <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
                  Open exceptions ({m.unresolvedExceptions.value})
                </h2>
                <Link to="/admin/exceptions" className="text-xs font-semibold text-brand-orange hover:underline">View queue</Link>
              </div>
              {data.exceptionsPreview.length === 0 ? (
                <p className="mt-4 text-sm text-emerald-300">No open operational exceptions right now.</p>
              ) : (
                <ul className="mt-4 divide-y divide-slate-800 text-sm">
                  {data.exceptionsPreview.map((item, idx) => (
                    <li key={`${item.type}-${item.reference}-${idx}`} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge label={exceptionPriorityLabels[item.priority]} tone={priorityTone(item.priority)} />
                          <span className="font-medium text-slate-200">{exceptionTypeLabels[item.type] ?? item.type}</span>
                        </div>
                        <p className="mt-1 truncate text-xs text-slate-400">{item.summary}</p>
                      </div>
                      <Link to={item.href} className="shrink-0 text-xs font-semibold text-brand-orange hover:underline">Review</Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className={`${adminCard} space-y-4`}>
              <h2 className="font-semibold text-white">Data Coverage & Honest Disclosures</h2>
              <ReportUnavailable>{data.unavailable.profitability.reason}</ReportUnavailable>
              <ReportUnavailable>{data.unavailable.conversionFunnel.reason}</ReportUnavailable>
              <p className="text-xs text-slate-400">
                Net collections are cash/payment receipts minus processed refunds — not accounting revenue or profit. Cash handovers are custody transfers and never counted as revenue.
              </p>
              <div className="flex flex-wrap gap-3 pt-1 text-xs font-semibold text-brand-orange">
                <Link to="/admin/analytics" className="hover:underline">Open detailed analytics</Link>
                <Link to="/admin/reports" className="hover:underline">Export CSV reports</Link>
                <Link to="/admin/audit" className="hover:underline">Review audit log</Link>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
