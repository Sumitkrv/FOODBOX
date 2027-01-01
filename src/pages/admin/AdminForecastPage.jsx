import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, TrendingUp } from "lucide-react";
import { privateGet } from "@/lib/auth-client";
import { adminSubscriptionForecast } from "@/lib/subscription-api";

const card = "rounded-2xl border border-slate-800 bg-slate-900 p-5";
const inputClass = "rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";

function indiaDay(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);
}

const fmtMilli = (milli, unit) => `${(milli / 1000).toFixed(unit === "piece" || unit === "pack" ? 0 : 2)} ${unit}`;

export default function AdminForecastPage() {
  const [from, setFrom] = useState(() => indiaDay(0));
  const [to, setTo] = useState(() => indiaDay(14));
  const [zoneId, setZoneId] = useState("");

  const zonesQuery = useQuery({
    queryKey: ["admin", "zones-list"],
    queryFn: ({ signal }) => privateGet("/admin/delivery-zones?limit=100", { signal }),
  });
  const forecastQuery = useQuery({
    queryKey: ["admin", "subscription-forecast", from, to, zoneId],
    queryFn: ({ signal }) => adminSubscriptionForecast({ from, to, zoneId: zoneId || undefined }, signal),
    enabled: Boolean(from && to && from <= to),
  });

  const forecast = forecastQuery.data;
  const zones = zonesQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            <TrendingUp className="h-6 w-6 text-brand-orange" aria-hidden="true" />
            Ingredient Demand Forecast
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Compares confirmed orders, open checkouts, and planned subscription cycles against free usable stock without reserving anything or double counting.
          </p>
        </div>
        <Link to="/admin/subscriptions" className="text-sm font-semibold text-brand-orange hover:underline">← Back to Subscriptions</Link>
      </div>

      <section className={`${card} flex flex-wrap items-end gap-4`}>
        <label className="text-sm">
          <span className="mb-1 block text-slate-300">From (IST)</span>
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-300">To (IST)</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-300">Delivery zone</span>
          <select value={zoneId} onChange={(e) => setZoneId(e.target.value)} className={inputClass}>
            <option value="">All zones</option>
            {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.name}</option>)}
          </select>
        </label>
      </section>

      {forecastQuery.isPending && <p role="status" className="text-sm text-slate-400">Calculating forecast…</p>}
      {forecastQuery.error && <p role="alert" className="rounded-xl bg-red-950/60 p-4 text-sm text-red-200">{forecastQuery.error.message}</p>}

      {forecast && (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className={card}><p className="text-xs text-slate-400">Selected cycles</p><p className="mt-1 text-2xl font-extrabold">{forecast.cycles.selected}</p></div>
            <div className={card}><p className="text-xs text-slate-400">Estimated from defaults</p><p className="mt-1 text-2xl font-extrabold">{forecast.cycles.estimatedFromDefaults}</p></div>
            <div className={card}><p className="text-xs text-amber-300">Incomplete selections</p><p className="mt-1 text-2xl font-extrabold text-amber-200">{forecast.cycles.incompleteSelection}</p></div>
            <div className={card}><p className="text-xs text-slate-400">Not calculable</p><p className="mt-1 text-2xl font-extrabold">{forecast.cycles.notCalculable}</p></div>
          </section>

          {forecast.truncated && (
            <p role="alert" className="flex items-center gap-2 rounded-xl bg-amber-950/50 p-3 text-sm text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              Some records exceeded the forecast read limit. Narrow the date range or filter by zone.
            </p>
          )}

          <section className={card}>
            {forecast.ingredients.length === 0 ? (
              <p className="text-sm text-slate-400">No demand recorded for this date range.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 text-xs uppercase text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Ingredient</th>
                      <th className="py-2 pr-3 text-right">Committed</th>
                      <th className="py-2 pr-3 text-right">Reserved</th>
                      <th className="py-2 pr-3 text-right">Planned</th>
                      <th className="py-2 pr-3 text-right">On hand</th>
                      <th className="py-2 pr-3 text-right">Available</th>
                      <th className="py-2 text-right">Shortfall</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {forecast.ingredients.map((item) => (
                      <tr key={item.ingredientId}>
                        <td className="py-2.5 pr-3 font-semibold text-white">{item.name}</td>
                        <td className="py-2.5 pr-3 text-right text-xs tabular-nums">{fmtMilli(item.committedMilli, item.unit)}</td>
                        <td className="py-2.5 pr-3 text-right text-xs tabular-nums">{fmtMilli(item.reservedMilli, item.unit)}</td>
                        <td className="py-2.5 pr-3 text-right text-xs tabular-nums">{fmtMilli(item.plannedMilli, item.unit)}</td>
                        <td className="py-2.5 pr-3 text-right text-xs tabular-nums">{fmtMilli(item.onHandMilli, item.unit)}</td>
                        <td className="py-2.5 pr-3 text-right text-xs tabular-nums">{fmtMilli(item.availableMilli, item.unit)}</td>
                        <td className={`py-2.5 text-right text-xs font-bold tabular-nums ${item.shortfallMilli > 0 ? "text-red-300" : "text-emerald-300"}`}>
                          {fmtMilli(item.shortfallMilli, item.unit)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
