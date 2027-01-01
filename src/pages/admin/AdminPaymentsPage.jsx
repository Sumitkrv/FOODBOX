import { useState } from "react";
import { Link } from "react-router-dom";
import { input, panel, primary, secondary } from "@/components/admin/styles";
import PaymentArt from "@/components/payments/PaymentArt";
import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { orderLabel, orderTime, paymentLabel, paymentStates } from "@/lib/orders";
import { exceptionLabels, payMethodLabels } from "@/lib/payment-labels";

const none = { q: "", method: "", status: "", from: "", to: "", attention: "", page: 1 };
const names = ["q", "method", "status", "from", "to"];
const queryOf = (values) => new URLSearchParams(Object.entries(values).filter(([, value]) => value !== "")).toString();

function Totals({ from, to }) {
  const { data, pending, error, reload } = useCatalogue(`/admin/payments/summary?${queryOf({ from, to })}`, { privateAccess: true, live: true });
  const money = (total) => [priceText(total.totalMinor), `${total.count} ${total.count === 1 ? "record" : "records"}`];
  const cards = data && [
    ["Verified online", ...money(data.online)],
    ["Cash received", ...money(data.cod)],
    ["Cash still to collect", ...money(data.codOutstanding)],
    ["Refunds processed", ...money(data.refundsProcessed)],
    ["Refunds on their way", ...money(data.refundsPending)],
    ["Net after processed refunds", priceText(data.netCollectedMinor), "Online and cash, less refunds"],
    ["Online payments pending", data.pendingPayments, "Not yet paid or closed"],
    ["Failed attempts", data.failedAttempts, "Tries that did not go through"],
    ["Need attention", data.needsAttention, "A person has to look"],
    ["Online success rate", data.success.ratePercent === null ? "No data" : `${data.success.ratePercent}%`, `${data.success.paid} paid of ${data.success.paid + data.success.lapsed} finished online orders`],
  ];
  return (
    <section aria-label="Payment totals" className="space-y-2">
      {pending && <p role="status" className="text-sm">Loading totals…</p>}
      {error && <CatalogueError error={error} retry={reload} />}
      {cards && <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {cards.map(([label, value, about]) => (
          <div key={label} className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <dt className="text-xs text-slate-400">{label}</dt>
            <dd className="mt-1 break-words text-lg font-bold">{value}</dd>
            <dd className="text-xs text-slate-400">{about}</dd>
          </div>
        ))}
      </dl>}
      <p className="text-xs text-slate-400">These are FOODBOX&apos;s own records{from || to ? " for the chosen dates" : ""}. They are not a bank settlement, and gateway fees are not taken off.</p>
    </section>
  );
}

export default function AdminPaymentsPage() {
  const [applied, setApplied] = useState(none);
  const [form, setForm] = useState(0);
  const { data, pending, error, meta, reload } = useCatalogue(`/admin/payments?${queryOf(applied)}`, { privateAccess: true, live: true });
  const reset = (next) => { setApplied(next); setForm((count) => count + 1); };
  return (
    <div className="min-w-0 space-y-4">
      <section className={`${panel} space-y-4`}>
        <h1 className="text-xl font-semibold">Payments</h1>
        <Totals from={applied.from} to={applied.to} />
      </section>
      <section className={`${panel} space-y-4`} aria-label="Payment records">
        <form key={form} aria-label="Find payments" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          setApplied({ ...applied, ...Object.fromEntries(names.map((name) => [name, values.get(name).trim()])), page: 1 });
        }}>
          <label className="min-w-0 text-sm">Order or gateway reference<input name="q" type="search" minLength={4} maxLength={160} className={input} defaultValue={applied.q} /></label>
          <label className="text-sm">Method
            <select name="method" className={input} defaultValue={applied.method}><option value="">Any method</option>{Object.entries(payMethodLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          </label>
          <label className="text-sm">Status
            <select name="status" className={input} defaultValue={applied.status}><option value="">Any status</option>{paymentStates.map((status) => <option key={status} value={status}>{orderLabel(status)}</option>)}</select>
          </label>
          <label className="text-sm">From<input name="from" type="date" className={input} defaultValue={applied.from} /></label>
          <label className="text-sm">Until<input name="to" type="date" className={input} defaultValue={applied.to} /></label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 xl:col-span-5">
            <button type="submit" className={primary}>Search</button>
            <button type="button" className={secondary} onClick={() => reset(none)}>Reset</button>
            <button type="button" className={secondary} aria-pressed={applied.attention === "true"} onClick={() => reset({ ...none, attention: applied.attention ? "" : "true" })}>{applied.attention ? "Show all payments" : "Only those that need attention"}</button>
            <button type="button" className={secondary} onClick={reload}>Refresh</button>
          </div>
        </form>
        {pending && <p role="status" className="text-sm">Loading payments…</p>}
        {error && <CatalogueError error={error} retry={reload} />}
        {data?.length === 0 && <div className="py-4 text-center text-sm text-slate-300"><PaymentArt variant="empty" className="mx-auto h-28 w-auto" /><p>{applied.attention ? "No payment needs attention." : "No payments match."}</p></div>}
        {data?.length > 0 && <ul aria-label="Payments" className="space-y-3">
          {data.map((payment) => (
            <li key={payment.id} className="grid min-w-0 items-start gap-3 rounded-xl border border-slate-800 p-4 text-sm md:grid-cols-[2fr_1.5fr_1fr]">
              <div className="min-w-0 break-words">
                <Link className="break-all font-mono font-bold text-brand-orange hover:underline" to={`/admin/payments/${payment.id}`}>{payment.orderNumber}</Link>
                <p className="mt-1 text-slate-300">{orderTime(payment.createdAt)}</p>
                {payment.providerPaymentId && <p className="break-all font-mono text-xs text-slate-400">{payment.providerPaymentId}</p>}
              </div>
              <div className="min-w-0 space-y-1 break-words">
                <p>{orderLabel(payment.method)} · <strong>{paymentLabel(payment)}</strong></p>
                <p className="text-slate-300">Order {orderLabel(payment.orderStatus).toLowerCase()}</p>
                {payment.exception && <p className="font-semibold text-amber-300">{exceptionLabels[payment.exception.code]}</p>}
              </div>
              <p className="font-bold md:text-right">{priceText(payment.amountMinor)}</p>
            </li>
          ))}
        </ul>}
        {(applied.page > 1 || meta?.hasMore) && <nav aria-label="Payment pages" className="flex flex-wrap items-center gap-3 text-sm">
          <button type="button" className={secondary} disabled={applied.page === 1 || pending} onClick={() => setApplied({ ...applied, page: applied.page - 1 })}>Previous</button>
          <span>Page {applied.page}</span>
          <button type="button" className={secondary} disabled={!meta?.hasMore || pending} onClick={() => setApplied({ ...applied, page: applied.page + 1 })}>Next</button>
        </nav>}
      </section>
    </div>
  );
}
