import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, UserCheck } from "lucide-react";
import { adminCreateDeliveryAgent, adminListDeliveryAgents, adminUpdateDeliveryAgent } from "@/lib/delivery-agent-api";
import { agentAccountStatuses, assignmentTone, deliveryLabel, vehicleTypes } from "@/lib/delivery-agent-labels";

const card = "rounded-2xl border border-slate-800 bg-slate-900 p-5";
const inputClass = "w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";

export default function AdminDeliveryAgentsPage() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["admin", "delivery-agents"], queryFn: ({ signal }) => adminListDeliveryAgents(signal) });
  const agents = query.data ?? [];

  const [userId, setUserId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [vehicleType, setVehicleType] = useState("SCOOTER");
  const [maxQueued, setMaxQueued] = useState("4");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleCreate(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await adminCreateDeliveryAgent({ userId: userId.trim(), displayName: displayName.trim(), vehicleType, maxQueuedAssignments: Number(maxQueued) || 4 });
      setUserId("");
      setDisplayName("");
      setNotice("Delivery agent profile created.");
      await client.invalidateQueries({ queryKey: ["admin", "delivery-agents"] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(agent, nextStatus) {
    setBusy(true);
    setError("");
    try {
      await adminUpdateDeliveryAgent(agent.id, { version: agent.version, accountStatus: nextStatus });
      setNotice(`${agent.displayName} set to ${nextStatus}.`);
      await client.invalidateQueries({ queryKey: ["admin", "delivery-agents"] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-extrabold"><UserCheck className="h-6 w-6 text-brand-orange" aria-hidden="true" /> Delivery Agents</h1>
        <p className="mt-1 text-sm text-slate-400">Provision operational profiles for existing DELIVERY_AGENT user accounts. Agents cannot alter their status, zones, or capacity.</p>
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-950/60 p-3 text-sm text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-950/60 p-3 text-sm text-emerald-200">{notice}</p>}

      <form onSubmit={handleCreate} className={`${card} grid gap-3 sm:grid-cols-2 lg:grid-cols-5`}>
        <label className="text-xs">
          <span className="mb-1 block text-slate-400">User ID (DELIVERY_AGENT)</span>
          <input required value={userId} onChange={(e) => setUserId(e.target.value)} placeholder="24-char ObjectId" className={inputClass} />
        </label>
        <label className="text-xs">
          <span className="mb-1 block text-slate-400">Display name</span>
          <input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs">
          <span className="mb-1 block text-slate-400">Vehicle</span>
          <select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} className={inputClass}>
            {vehicleTypes.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </label>
        <label className="text-xs">
          <span className="mb-1 block text-slate-400">Max queued</span>
          <input type="number" min="1" max="10" value={maxQueued} onChange={(e) => setMaxQueued(e.target.value)} className={inputClass} />
        </label>
        <div className="flex items-end">
          <button type="submit" disabled={busy} className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-brand-orange px-4 text-sm font-bold text-slate-950">
            <Plus className="h-4 w-4" aria-hidden="true" /> Add profile
          </button>
        </div>
      </form>

      <section className={card}>
        {query.isPending && <p role="status" className="text-sm text-slate-400">Loading agents…</p>}
        {!query.isPending && agents.length === 0 && <p className="text-sm text-slate-400">No delivery agent profiles configured yet.</p>}
        <ul className="divide-y divide-slate-800 text-sm">
          {agents.map((agent) => (
            <li key={agent.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-bold text-white">{agent.displayName} <span className="ml-2 font-mono text-xs text-slate-400">{agent.agentReference}</span></p>
                <p className="text-xs text-slate-400">{deliveryLabel(vehicleTypes, agent.vehicleType)} · Availability: {agent.availability} · Workload: {agent.activeWorkload}/{agent.maxQueuedAssignments}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${assignmentTone(agent.accountStatus)}`}>
                  {deliveryLabel(agentAccountStatuses, agent.accountStatus)}
                </span>
                <select
                  value={agent.accountStatus}
                  disabled={busy}
                  onChange={(e) => toggleStatus(agent, e.target.value)}
                  aria-label={`Account status for ${agent.displayName}`}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                >
                  {agentAccountStatuses.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
