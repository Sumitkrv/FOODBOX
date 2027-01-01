import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { agentCard } from "@/pages/delivery/DeliveryAgentLayout";
import { useAuth } from "@/context/auth-context";
import { priceText } from "@/lib/catalogue";
import { fetchAgentAssignments, fetchAgentProfile, updateAgentProfile } from "@/lib/delivery-agent-api";
import { agentAvailability, assignmentStatuses, assignmentTone, deliveryLabel } from "@/lib/delivery-agent-labels";
import { useState } from "react";

export default function DeliveryAgentDashboardPage() {
  const { user } = useAuth();
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const profileQuery = useQuery({ queryKey: ["private", user.id, "agent-profile"], queryFn: ({ signal }) => fetchAgentProfile(signal) });
  const assignmentsQuery = useQuery({ queryKey: ["private", user.id, "agent-assignments", "open"], queryFn: ({ signal }) => fetchAgentAssignments({ limit: 10 }, signal) });

  const profile = profileQuery.data;
  const open = (assignmentsQuery.data?.data ?? []).filter((a) => ["OFFERED", "ACCEPTED", "PICKED_UP"].includes(a.status));

  async function setAvailability(next) {
    if (!profile?.configured) return;
    setBusy(true);
    setError("");
    try {
      const updated = await updateAgentProfile({ version: profile.version, availability: next });
      client.setQueryData(["private", user.id, "agent-profile"], updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      {profileQuery.isPending && <p role="status" className="text-sm">Loading agent dashboard…</p>}

      {profile && !profile.configured && (
        <div className={`${agentCard} space-y-2`}>
          <h1 className="text-xl font-extrabold">Profile not configured yet</h1>
          <p className="text-sm text-gray-600 dark:text-gray-300">Ask an administrator to create your delivery agent profile before accepting assignments.</p>
        </div>
      )}

      {profile?.configured && (
        <>
          <section className={`${agentCard} flex flex-wrap items-center justify-between gap-4`}>
            <div>
              <h1 className="text-2xl font-extrabold">{profile.displayName}</h1>
              <p className="text-xs text-gray-500">{profile.agentReference} · Status: <strong>{profile.accountStatus}</strong></p>
            </div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Availability">
              {agentAvailability.map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  disabled={busy || profile.accountStatus !== "ACTIVE"}
                  aria-pressed={profile.availability === code}
                  onClick={() => setAvailability(code)}
                  className={`min-h-10 rounded-full border px-4 text-xs font-bold transition disabled:opacity-45 ${profile.availability === code
                    ? "border-brand-orange bg-brand-orange text-gray-950"
                    : "border-gray-300 dark:border-gray-700"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>

          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className={agentCard}><p className="text-xs text-gray-500">Active workload</p><p className="mt-1 text-2xl font-extrabold">{profile.metrics.activeWorkload}/{profile.maxQueuedAssignments}</p></div>
            <div className={agentCard}><p className="text-xs text-gray-500">Completed</p><p className="mt-1 text-2xl font-extrabold">{profile.metrics.completedDeliveries}</p></div>
            <div className={agentCard}><p className="text-xs text-gray-500">Failed attempts</p><p className="mt-1 text-2xl font-extrabold">{profile.metrics.failedDeliveries}</p></div>
            <div className={agentCard}><p className="text-xs text-gray-500">COD collected</p><p className="mt-1 text-2xl font-extrabold">{priceText(profile.metrics.codCollectedMinor)}</p></div>
          </section>

          <section className={`${agentCard} space-y-3`}>
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-extrabold">Active & offered deliveries</h2>
              <Link to="/delivery-agent/assignments" className="text-xs font-bold text-brand-orange hover:underline">View all →</Link>
            </div>
            {open.length === 0 ? (
              <p className="text-sm text-gray-600 dark:text-gray-300">No active delivery assignments right now.</p>
            ) : (
              <ul className="space-y-3">
                {open.map((a) => (
                  <li key={a.id} className="rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <Link to={`/delivery-agent/assignments/${encodeURIComponent(a.id)}`} className="font-extrabold hover:underline">{a.orderNumber}</Link>
                        <p className="text-xs text-gray-500">{a.assignmentRef} · {a.zoneName ?? "Zone"} {a.deliveryLabel ? `· ${a.deliveryLabel}` : ""}</p>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${assignmentTone(a.status)}`}>
                        {deliveryLabel(assignmentStatuses, a.status)}
                      </span>
                    </div>
                    <Link to={`/delivery-agent/assignments/${encodeURIComponent(a.id)}`} className="btn-primary mt-3 inline-flex px-4 py-2 text-xs">
                      Open assignment
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
