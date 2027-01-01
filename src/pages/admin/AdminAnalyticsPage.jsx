import { useCallback, useEffect, useState } from "react";
import {
  adminCard, AdminPageHeader, AnalyticsBarChart, DashboardMetricCard, DateRangeFilter, EmptyState, ErrorState, LoadingSkeleton,
} from "@/components/admin/AdminPrimitives";
import ReportUnavailable from "@/components/admin/ReportUnavailable";
import { fetchAnalyticsTab } from "@/lib/admin-api";
import { groupIntervalLabels } from "@/lib/admin-labels";
import { priceText } from "@/lib/catalogue";

const tabs = [
  { id: "orders", label: "Orders" },
  { id: "collections", label: "Collections" },
  { id: "products", label: "Products" },
  { id: "customers", label: "Customers" },
  { id: "subscriptions", label: "Subscriptions" },
  { id: "inventory", label: "Inventory" },
  { id: "delivery", label: "Delivery" },
];

const fmtMoney = (v) => (v === null || v === undefined ? "N/A" : priceText(v));
const fmtPct = (v) => (v === null || v === undefined ? "N/A" : `${v}%`);

export default function AdminAnalyticsPage() {
  const [tab, setTab] = useState("orders");
  const [range, setRange] = useState({ preset: "30d", from: "", to: "" });
  const [groupBy, setGroupBy] = useState("day");
  const [state, setState] = useState({ pending: true });

  const load = useCallback((signal) => {
    const params = tab === "subscriptions"
      ? {}
      : { preset: range.preset, groupBy, ...(range.preset === "custom" && range.from && range.to ? { from: range.from, to: range.to } : {}) };
    fetchAnalyticsTab(tab, params, signal).then(
      (data) => { if (!signal?.aborted) setState({ data }); },
      (error) => { if (!signal?.aborted) setState({ error: error.message }); },
    );
  }, [tab, range, groupBy]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { setState({ pending: true }); load(controller.signal); }, 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  const d = state.data;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Business Analytics"
        subtitle="Server-aggregated metrics using Asia/Kolkata calendar boundaries and immutable order/payment records."
        action={tab !== "subscriptions" && (
          <div className="flex flex-wrap items-center gap-2">
            <DateRangeFilter {...range} onChange={setRange} />
            {["orders", "collections"].includes(tab) && (
              <>
                <label className="sr-only" htmlFor="analytics-groupby">Grouping interval</label>
                <select id="analytics-groupby" value={groupBy} onChange={(e) => setGroupBy(e.target.value)} className="min-h-10 rounded-lg border border-slate-700 bg-slate-900 px-3 text-sm text-slate-100">
                  {Object.entries(groupIntervalLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
              </>
            )}
          </div>
        )}
      />

      <div role="tablist" aria-label="Analytics sections" className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((item) => (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`shrink-0 rounded-lg px-3.5 py-2 text-sm font-medium transition ${tab === item.id ? "bg-brand-orange text-slate-950" : "bg-slate-800 text-slate-300 hover:bg-slate-700"}`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {state.pending && <LoadingSkeleton rows={4} label={`Loading ${tab} analytics…`} />}
      {state.error && <ErrorState message={state.error} onRetry={() => load()} />}

      {!state.pending && !state.error && d && (
        <>
          {tab === "orders" && (
            <div className="space-y-6">
              <p className="text-xs text-slate-400">Date basis: {d.dateBasis}. Period: {d.period.from} to {d.period.to}.</p>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <DashboardMetricCard label="Confirmed orders" value={d.summary.confirmedOrders} />
                <DashboardMetricCard label="Accepted value" value={fmtMoney(d.summary.acceptedValueMinor)} />
                <DashboardMetricCard label="Average order value" value={fmtMoney(d.summary.averageOrderValueMinor)} />
                <DashboardMetricCard label="Cancelled in period" value={d.summary.cancelledInPeriod} subtitle={`${d.summary.exceptionsInPeriod} exceptions`} />
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <AnalyticsBarChart title="Confirmed orders trend" rows={d.series.map((r) => ({ label: r.bucket, value: r.orders }))} />
                <AnalyticsBarChart title="Accepted value by zone" rows={d.byZone.map((r) => ({ label: r.zone, value: r.acceptedValueMinor }))} formatValue={fmtMoney} />
                <AnalyticsBarChart title="Orders by status" rows={d.byStatus.map((r) => ({ label: r.status, value: r.count }))} />
                <AnalyticsBarChart title="Popular delivery windows" rows={d.popularWindows.map((r) => ({ label: r.label, value: r.orders }))} />
              </div>
            </div>
          )}

          {tab === "collections" && (
            <div className="space-y-6">
              <p className="text-xs text-slate-400">{d.note}</p>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <DashboardMetricCard label="Online captured" value={fmtMoney(d.summary.onlineCapturedMinor)} subtitle={`${d.summary.onlineCount} payments`} />
                <DashboardMetricCard label="COD collected" value={fmtMoney(d.summary.codCollectedMinor)} subtitle={`${d.summary.codCount} receipts`} />
                <DashboardMetricCard label="Processed refunds" value={fmtMoney(d.summary.refundsProcessedMinor)} subtitle={`${d.summary.refundsPendingCount} pending (${fmtMoney(d.summary.refundsPendingMinor)})`} />
                <DashboardMetricCard label="Net collections" value={fmtMoney(d.summary.netCollectionsMinor)} tone={d.summary.netCollectionsMinor < 0 ? "bad" : "good"} delta={d.comparison.netChangePct} />
              </div>
              <AnalyticsBarChart title="Net collections by period" subtitle="May be negative when historical refunds exceed current collections" rows={d.series.map((r) => ({ label: r.bucket, value: r.netMinor }))} formatValue={fmtMoney} />
              <div className="grid gap-4 sm:grid-cols-3">
                <DashboardMetricCard label="Outstanding COD" value={fmtMoney(d.cashCustody.outstandingCodMinor)} subtitle={`${d.cashCustody.outstandingCodCount} unpaid orders`} />
                <DashboardMetricCard label="Unreconciled cash" value={fmtMoney(d.cashCustody.unreconciledCashMinor)} subtitle={`${d.cashCustody.unreconciledCashCount} receipts`} />
                <DashboardMetricCard label="Discrepant handovers" value={d.cashCustody.discrepantHandoversCount} tone={d.cashCustody.discrepantHandoversCount > 0 ? "warn" : "good"} />
              </div>
              <div className={adminCard}><ReportUnavailable>{d.profitability.reason}</ReportUnavailable></div>
            </div>
          )}

          {tab === "products" && (
            <div className="space-y-6">
              <p className="text-xs text-slate-400">Date basis: {d.dateBasis}.</p>
              <div className="grid gap-6 lg:grid-cols-2">
                <AnalyticsBarChart title="Top products by allocated value" rows={d.products.slice(0, 10).map((p) => ({ label: `${p.name} (${p.servingsSold} srv)`, value: p.allocatedValueMinor }))} formatValue={fmtMoney} />
                <AnalyticsBarChart title="Category performance" rows={d.categories.slice(0, 10).map((c) => ({ label: c.category, value: c.allocatedValueMinor }))} formatValue={fmtMoney} />
                <AnalyticsBarChart title="Popular add-ons" rows={d.addOns.slice(0, 10).map((a) => ({ label: `${a.name} (${a.unitsSold})`, value: a.valueMinor }))} formatValue={fmtMoney} />
                <AnalyticsBarChart title="Meal box plans ordered" rows={d.boxPlans.map((b) => ({ label: `${b.planName} (${b.boxesOrdered} boxes)`, value: b.valueMinor }))} formatValue={fmtMoney} />
              </div>
            </div>
          )}

          {tab === "customers" && (
            <div className="space-y-6">
              <p className="text-xs text-slate-400">{d.note}</p>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <DashboardMetricCard label="New registrations" value={d.newRegistrations} subtitle={`${d.totalRegisteredCustomers} total registered`} />
                <DashboardMetricCard label="Purchasing customers" value={d.purchasingCustomers} subtitle={`${d.newPurchasingCustomers} new · ${d.returningPurchasingCustomers} returning`} />
                <DashboardMetricCard label="Repeat purchase rate" value={fmtPct(d.repeatPurchaseRatePct)} subtitle={`${d.repeatInPeriodCustomers} ordered 2+ times`} />
                <DashboardMetricCard label="Observed avg spend" value={fmtMoney(d.observedAverageSpendPerCustomerMinor)} subtitle="Historical, not future LTV" />
              </div>
              <div className={adminCard}><ReportUnavailable>{d.conversionFunnel.reason}</ReportUnavailable></div>
            </div>
          )}

          {tab === "subscriptions" && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <DashboardMetricCard label="Total subscriptions" value={d.total} subtitle={`${d.byStatus.ACTIVE ?? 0} active`} />
                <DashboardMetricCard label="Upcoming confirmed" value={d.upcomingConfirmedDeliveries} />
                <DashboardMetricCard label="Retention rate (30d+)" value={fmtPct(d.retentionRate === null ? null : Math.round(d.retentionRate * 1000) / 10)} />
                <DashboardMetricCard label="Est. monthly value" value={fmtMoney(d.estimatedMonthlyMinor)} subtitle="Estimate only — not collected money" />
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <AnalyticsBarChart title="By frequency" rows={Object.entries(d.byFrequency).map(([k, v]) => ({ label: k, value: v }))} />
                <AnalyticsBarChart title="By billing mode" rows={Object.entries(d.byBillingMode).map(([k, v]) => ({ label: k, value: v }))} />
              </div>
            </div>
          )}

          {tab === "inventory" && (
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <DashboardMetricCard label="Low / reorder / out" value={`${d.summary.ingredients.low} / ${d.summary.ingredients.reorder} / ${d.summary.ingredients.out}`} />
                <DashboardMetricCard label="Near expiry batches" value={d.summary.batches.nearExpiry} subtitle={`${d.summary.batches.expired} expired`} />
                <DashboardMetricCard label="Open alerts" value={d.summary.openAlerts} />
                <DashboardMetricCard label="Waste (last 30 days)" value={fmtMoney(d.summary.waste.last30Days.knownMinor)} subtitle={`${d.summary.waste.last30Days.records} records`} />
              </div>
              <section className={adminCard}>
                <h2 className="font-semibold text-white">Forecast shortfalls ({d.forecast.from} to {d.forecast.to})</h2>
                <p className="mt-1 text-xs text-slate-400">Read-only forecast comparison. Viewing this does not reserve stock or place supplier orders.</p>
                {d.forecast.ingredients.length === 0 ? (
                  <div className="mt-4"><EmptyState message="No planned ingredient demand in this range." /></div>
                ) : (
                  <div className="mt-4 overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-800 text-xs text-slate-400">
                        <tr>
                          <th className="py-2 pr-4">Ingredient</th>
                          <th className="py-2 pr-4">Available</th>
                          <th className="py-2 pr-4">Planned</th>
                          <th className="py-2">Shortfall</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {d.forecast.ingredients.slice(0, 20).map((ing) => (
                          <tr key={ing.ingredientId}>
                            <td className="py-2 pr-4 font-medium">{ing.name}</td>
                            <td className="py-2 pr-4 tabular-nums">{ing.availableMilli / 1000} {ing.unit}</td>
                            <td className="py-2 pr-4 tabular-nums">{ing.plannedMilli / 1000} {ing.unit}</td>
                            <td className={`py-2 tabular-nums ${ing.shortfallMilli > 0 ? "font-semibold text-amber-300" : "text-slate-400"}`}>{ing.shortfallMilli / 1000} {ing.unit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === "delivery" && (
            <div className="space-y-6">
              <p className="text-xs text-slate-400">{d.note}</p>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <DashboardMetricCard label="Delivered orders" value={d.deliveredOrders} subtitle={`Completion rate: ${fmtPct(d.completionRatePct)}`} />
                <DashboardMetricCard label="On-time rate" value={fmtPct(d.onTimeRatePct)} subtitle={`${d.onTimeDeliveries} within window`} />
                <DashboardMetricCard label="Failed attempt rate" value={fmtPct(d.failedAttemptRatePct)} subtitle={`${d.failedAttempts} attempts (${d.failedUniqueOrders} orders)`} />
                <DashboardMetricCard label="Dispatch backlog" value={d.dispatchBacklog} tone={d.dispatchBacklog > 0 ? "warn" : "good"} />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <DashboardMetricCard label="Avg prep duration (confirm → issue)" value={d.avgPrepMinutes === null ? "N/A" : `${d.avgPrepMinutes} min`} />
                <DashboardMetricCard label="Avg post-issue to delivery" value={d.avgPostIssueToDeliveryMinutes === null ? "N/A" : `${d.avgPostIssueToDeliveryMinutes} min`} />
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <AnalyticsBarChart title="Assignments by zone" rows={d.byZone.map((z) => ({ label: z.zone, value: z.assignments }))} />
                <AnalyticsBarChart title="Current agent workload" rows={d.activeAgentWorkload.map((a) => ({ label: `${a.name} (${a.onRoad} on road)`, value: a.activeAssignments }))} />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
