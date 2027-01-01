import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { agentCard } from "@/pages/delivery/DeliveryAgentLayout";
import { useAuth } from "@/context/auth-context";
import { priceText } from "@/lib/catalogue";
import { fetchAgentAssignments } from "@/lib/delivery-agent-api";
import { assignmentStatuses, assignmentTone, deliveryLabel } from "@/lib/delivery-agent-labels";
import { closingText } from "@/lib/delivery-labels";

export default function DeliveryAgentAssignmentsPage({ historyOnly = false }) {
  const { user } = useAuth();
  const [status, setStatus] = useState(historyOnly ? "COMPLETED" : "");
  const query = useQuery({
    queryKey: ["private", user.id, "agent-assignments", status, historyOnly],
    queryFn: ({ signal }) => fetchAgentAssignments({ status: status || undefined, limit: 30 }, signal),
  });
  const rows = (query.data?.data ?? []).filter((a) => !historyOnly || ["COMPLETED", "FAILED", "DECLINED", "EXPIRED", "REVOKED"].includes(a.status));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">{historyOnly ? "Delivery History" : "Assignments"}</h1>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter assignments by status" className="min-h-10 rounded-xl border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-900">
          <option value="">All statuses</option>
          {assignmentStatuses.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
      </div>
      {query.isPending && <p role="status" className="text-sm">Loading assignments…</p>}
      {query.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{query.error.message}</p>}
      {!query.isPending && rows.length === 0 && (
        <div className={agentCard}><p className="text-sm text-gray-600 dark:text-gray-300">No delivery assignments match this filter.</p></div>
      )}
      <ul className="space-y-3">
        {rows.map((a) => (
          <li key={a.id} className={`${agentCard} space-y-2 text-sm`}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <Link to={`/delivery-agent/assignments/${encodeURIComponent(a.id)}`} className="font-extrabold hover:underline">{a.orderNumber}</Link>
                <p className="text-xs text-gray-500">{a.assignmentRef} · Assigned {closingText(a.assignedAt)} IST</p>
              </div>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${assignmentTone(a.status)}`}>{deliveryLabel(assignmentStatuses, a.status)}</span>
            </div>
            {a.address && <p className="text-xs text-gray-600 dark:text-gray-300">{a.address.line1}, {a.address.city} {a.address.postalCode}</p>}
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{a.paymentMethod === "cod" ? `COD · ${priceText(a.totalMinor ?? 0)}` : "Online payment"}</span>
              <Link to={`/delivery-agent/assignments/${encodeURIComponent(a.id)}`} className="text-xs font-bold text-brand-orange hover:underline">Manage →</Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
