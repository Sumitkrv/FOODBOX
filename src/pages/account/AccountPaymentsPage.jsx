import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CreditCard } from "lucide-react";
import {
  accountCard, AccountPageHeader, EmptyState, ErrorState, LoadingSkeleton, PaymentStatusBadge,
} from "@/components/account/AccountLayout";
import DocumentButton from "@/components/payments/DocumentButton";
import { useAuth } from "@/context/auth-context";
import { fetchCustomerPayments } from "@/lib/account-api";
import { priceText } from "@/lib/catalogue";
import { orderTime } from "@/lib/orders";
import { payMethodLabels } from "@/lib/payment-labels";

const inputClass = "min-h-10 rounded-xl border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-800";

export default function AccountPaymentsPage() {
  const { user } = useAuth();
  const [status, setStatus] = useState("");
  const [method, setMethod] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ["private", user.id, "payments", status, method, from, to, page],
    queryFn: ({ signal }) => fetchCustomerPayments({
      page, limit: 10, status: status || undefined, method: method || undefined, from: from || undefined, to: to || undefined,
    }, signal),
  });

  const rows = query.data?.data ?? [];
  const meta = query.data?.meta;

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title="Payment History"
        subtitle="Review verified payments, cash-on-delivery collections, refunds, and downloadable receipts or order summaries."
      />

      <section className={`${accountCard} flex flex-wrap items-end gap-3`}>
        <label className="text-xs font-semibold">
          <span className="mb-1 block text-gray-500">Status</span>
          <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className={inputClass}>
            <option value="">All statuses</option>
            <option value="captured">Paid (online)</option>
            <option value="collected">Collected (cash)</option>
            <option value="authorized">Authorized (pending)</option>
            <option value="pending_payment">Pending payment</option>
            <option value="pending_collection">Cash on delivery due</option>
            <option value="refund_pending">Refund pending</option>
            <option value="partially_refunded">Partially refunded</option>
            <option value="refunded">Refunded</option>
            <option value="failed">Failed</option>
          </select>
        </label>
        <label className="text-xs font-semibold">
          <span className="mb-1 block text-gray-500">Method</span>
          <select value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }} className={inputClass}>
            <option value="">All methods</option>
            <option value="online">Online</option>
            <option value="cod">Cash on delivery</option>
          </select>
        </label>
        <label className="text-xs font-semibold">
          <span className="mb-1 block text-gray-500">From</span>
          <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className={inputClass} />
        </label>
        <label className="text-xs font-semibold">
          <span className="mb-1 block text-gray-500">To</span>
          <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className={inputClass} />
        </label>
      </section>

      {query.isPending && <LoadingSkeleton lines={4} label="Loading payment history…" />}
      {query.error && <ErrorState message={query.error.message} onRetry={() => query.refetch()} />}
      {!query.isPending && !query.error && rows.length === 0 && (
        <EmptyState
          icon={CreditCard}
          title="No payment records found"
          description="Payments and cash-on-delivery collections for your orders will appear here."
          action={<Link to="/meal-kits" className="btn-primary inline-flex px-5 py-2 text-sm">Browse meal kits</Link>}
        />
      )}

      {rows.length > 0 && (
        <div className="space-y-4">
          {rows.map((payment, idx) => (
            <article key={`${payment.orderNumber}-${payment.createdAt}-${idx}`} className={`${accountCard} space-y-3 text-sm`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <Link to={`/account/orders/${encodeURIComponent(payment.orderNumber)}`} className="font-extrabold hover:underline">
                    {payment.orderNumber}
                  </Link>
                  <p className="text-xs text-gray-500">
                    {payMethodLabels[payment.method] ?? payment.method} · {orderTime(payment.createdAt)}
                    {payment.reference ? ` · Ref ${payment.reference}` : ""}
                  </p>
                </div>
                <PaymentStatusBadge status={payment.status} />
              </div>

              <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-gray-50 p-3 text-xs sm:grid-cols-4 dark:bg-gray-800/70">
                <div><dt className="text-gray-500">Order total</dt><dd className="font-bold tabular-nums">{priceText(payment.amountMinor)}</dd></div>
                <div><dt className="text-gray-500">Captured / received</dt><dd className="font-bold tabular-nums">{priceText(payment.capturedMinor)}</dd></div>
                <div><dt className="text-gray-500">Outstanding</dt><dd className="font-bold tabular-nums">{priceText(payment.outstandingMinor)}</dd></div>
                <div><dt className="text-gray-500">Refunded</dt><dd className="font-bold tabular-nums">{priceText(payment.refundedMinor)}{payment.refundPendingMinor > 0 ? ` (${priceText(payment.refundPendingMinor)} pending)` : ""}</dd></div>
              </dl>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <Link to={`/account/orders/${encodeURIComponent(payment.orderNumber)}`} className="text-xs font-bold text-brand-orange hover:underline">
                  View order details →
                </Link>
                {payment.document && (
                  <DocumentButton
                    path={`/orders/${encodeURIComponent(payment.orderNumber)}/invoice`}
                    fileName={`${payment.orderNumber}-${payment.document.kind}.pdf`}
                    label={`Download ${payment.document.label}`}
                  />
                )}
              </div>
            </article>
          ))}

          {meta && meta.totalPages > 1 && (
            <div className="flex items-center justify-between text-sm">
              <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="btn-secondary px-4 py-2 disabled:opacity-45">Previous</button>
              <span className="text-xs text-gray-500">Page {meta.page} of {meta.totalPages}</span>
              <button type="button" disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)} className="btn-secondary px-4 py-2 disabled:opacity-45">Next</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
