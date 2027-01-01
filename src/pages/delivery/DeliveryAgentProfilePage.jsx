import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { agentCard } from "@/pages/delivery/DeliveryAgentLayout";
import { useAuth } from "@/context/auth-context";
import { fetchAgentProfile, updateAgentProfile } from "@/lib/delivery-agent-api";
import { agentAvailability, vehicleTypes, deliveryLabel } from "@/lib/delivery-agent-labels";

const inputClass = "mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-800";

export default function DeliveryAgentProfilePage() {
  const { user } = useAuth();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["private", user.id, "agent-profile"], queryFn: ({ signal }) => fetchAgentProfile(signal) });
  const profile = query.data;

  const [displayName, setDisplayName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [availability, setAvailability] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    if (!profile?.configured) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await updateAgentProfile({
        version: profile.version,
        displayName: (displayName || profile.displayName).trim(),
        availability: availability || profile.availability,
        contactPhone: contactPhone === "" ? profile.contactPhone : contactPhone.trim() || null,
      });
      client.setQueryData(["private", user.id, "agent-profile"], updated);
      setNotice("Profile updated.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-extrabold">Agent Profile</h1>
      {query.isPending && <p role="status" className="text-sm">Loading profile…</p>}
      {profile && !profile.configured && <div className={agentCard}><p className="text-sm text-gray-600 dark:text-gray-300">Ask an administrator to configure your delivery agent profile.</p></div>}
      {profile?.configured && (
        <form onSubmit={save} className={`${agentCard} space-y-4`}>
          <p className="text-xs text-gray-500">
            Reference: <strong>{profile.agentReference}</strong> · Account status: <strong>{profile.accountStatus}</strong> · Vehicle: <strong>{deliveryLabel(vehicleTypes, profile.vehicleType)}</strong>
          </p>
          {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
          <label className="block text-sm font-semibold">
            Display name
            <input value={displayName || profile.displayName} onChange={(e) => setDisplayName(e.target.value)} className={inputClass} />
          </label>
          <label className="block text-sm font-semibold">
            Optional contact phone (not shown publicly)
            <input value={contactPhone || profile.contactPhone || ""} onChange={(e) => setContactPhone(e.target.value)} placeholder="+919000000000" className={inputClass} />
          </label>
          <label className="block text-sm font-semibold">
            Availability
            <select value={availability || profile.availability} onChange={(e) => setAvailability(e.target.value)} className={inputClass}>
              {agentAvailability.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          <p className="text-xs text-gray-500">Zones, account status, and capacity limits are managed by administrators only.</p>
          <button type="submit" disabled={busy} className="btn-primary px-5 py-2.5 text-sm">Save changes</button>
        </form>
      )}
    </div>
  );
}
