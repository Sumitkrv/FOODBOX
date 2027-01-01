import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CheckCircle2, MapPin, Navigation, Square, XCircle } from "lucide-react";
import { agentCard } from "@/pages/delivery/DeliveryAgentLayout";
import { useAuth } from "@/context/auth-context";
import { priceText } from "@/lib/catalogue";
import {
  acceptAgentAssignment, collectAgentCod, completeAgentAssignment, declineAgentAssignment, failAgentAssignment, fetchAgentAssignment,
  pickupAgentAssignment, sendAgentLocation, startAgentTracking, stopAgentTracking,
} from "@/lib/delivery-agent-api";
import { assignmentStatuses, assignmentTone, declineReasons, deliveryLabel, failureReasons } from "@/lib/delivery-agent-labels";
import { closingText } from "@/lib/delivery-labels";

const inputClass = "mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-800";

export default function DeliveryAgentAssignmentDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const client = useQueryClient();

  const query = useQuery({
    queryKey: ["private", user.id, "agent-assignment", id],
    queryFn: ({ signal }) => fetchAgentAssignment(id, signal),
  });

  const [declineReason, setDeclineReason] = useState("AT_CAPACITY");
  const [pickupChecked, setPickupChecked] = useState(false);
  const [handoffNote, setHandoffNote] = useState("");
  const [proofCode, setProofCode] = useState("");
  const [failReason, setFailReason] = useState("CUSTOMER_UNAVAILABLE");
  const [failNote, setFailNote] = useState("");
  const [packageReturned, setPackageReturned] = useState(false);
  const [codRef, setCodRef] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Explicit permission-based GPS watcher state (never starts automatically).
  const watchRef = useRef(null);
  const seqRef = useRef(0);
  const sessionRef = useRef(null);
  const [sharing, setSharing] = useState(false);
  const [geoStatus, setGeoStatus] = useState("");

  useEffect(() => {
    return () => {
      if (watchRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchRef.current);
        watchRef.current = null;
      }
    };
  }, []);

  const assignment = query.data;

  async function refresh(msg) {
    setError("");
    if (msg) setNotice(msg);
    await client.invalidateQueries({ queryKey: ["private", user.id, "agent-assignment", id] });
    await client.invalidateQueries({ queryKey: ["private", user.id, "agent-assignments"] });
    await client.invalidateQueries({ queryKey: ["private", user.id, "agent-profile"] });
  }

  async function run(work, msg) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
      await refresh(msg);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function startGpsSharing() {
    setError("");
    if (!navigator.geolocation) {
      setGeoStatus("Browser geolocation is not supported on this device.");
      return;
    }
    try {
      const started = await startAgentTracking(id);
      sessionRef.current = started.sessionId;
      seqRef.current = assignment?.tracking?.lastSeq ?? 0;
      setSharing(true);
      setGeoStatus("Location sharing active while this tab remains open.");
      watchRef.current = navigator.geolocation.watchPosition(
        async (position) => {
          seqRef.current += 1;
          try {
            await sendAgentLocation(id, {
              trackingSessionId: sessionRef.current,
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              accuracyMeters: Math.round(position.coords.accuracy),
              deviceTimestamp: new Date(position.timestamp).toISOString(),
              seq: seqRef.current,
            });
            setGeoStatus(`Last update sent at ${new Date().toLocaleTimeString()} (±${Math.round(position.coords.accuracy)} m).`);
          } catch (err) {
            if (err.code === "TRACKING_UNAVAILABLE") void stopGpsSharing();
            else if (err.code !== "RATE_LIMITED") setGeoStatus(err.message);
          }
        },
        (geoErr) => {
          setGeoStatus(`Location permission unavailable: ${geoErr.message}`);
          void stopGpsSharing();
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15_000 },
      );
    } catch (err) {
      setError(err.message);
    }
  }

  async function stopGpsSharing() {
    if (watchRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchRef.current);
      watchRef.current = null;
    }
    setSharing(false);
    sessionRef.current = null;
    setGeoStatus("Location sharing stopped.");
    await stopAgentTracking(id).catch(() => {});
    await refresh();
  }

  if (query.isPending) return <p role="status" className="text-sm">Loading assignment…</p>;
  if (query.error) return <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800">{query.error.message}</p>;

  const unpaidCod = assignment.payment?.method === "cod" && ["pending_collection", "pending"].includes(assignment.payment.status);

  return (
    <div className="space-y-5">
      <Link to="/delivery-agent/assignments" className="text-xs font-bold text-brand-orange hover:underline">← Back to assignments</Link>

      <section className={`${agentCard} space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-2xl font-extrabold">{assignment.orderNumber}</h1>
            <p className="text-xs text-gray-500">{assignment.assignmentRef} · Gen {assignment.generation} · Custody: {assignment.custodyState.replaceAll("_", " ")}</p>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-bold ${assignmentTone(assignment.status)}`}>
            {deliveryLabel(assignmentStatuses, assignment.status)}
          </span>
        </div>
        {assignment.address && (
          <div className="rounded-2xl bg-gray-50 p-3 text-sm dark:bg-gray-800/70">
            <p className="font-bold">{assignment.address.recipientName}</p>
            <p className="text-xs text-gray-600 dark:text-gray-300">{assignment.address.line1}, {assignment.address.city} {assignment.address.postalCode}</p>
            {assignment.address.deliveryInstructions && <p className="mt-1 text-xs italic">Note: {assignment.address.deliveryInstructions}</p>}
          </div>
        )}
        {assignment.deliveryLabel && <p className="text-xs text-gray-500">Window: {assignment.deliveryDate} · {assignment.deliveryLabel}</p>}
        {assignment.offerExpiresAt && assignment.status === "OFFERED" && (
          <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">Offer expires: {closingText(assignment.offerExpiresAt)} IST</p>
        )}
      </section>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{notice}</p>}

      {/* OFFERED */}
      {assignment.status === "OFFERED" && (
        <section className={`${agentCard} space-y-4`}>
          <h2 className="text-lg font-extrabold">Respond to offer</h2>
          <button type="button" disabled={busy} onClick={() => run(() => acceptAgentAssignment(id, assignment.version), "Assignment accepted.")} className="btn-primary w-full py-3 text-sm">
            Accept delivery
          </button>
          <div className="flex flex-wrap gap-2">
            <select value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} aria-label="Decline reason" className={`${inputClass} mt-0 flex-1`}>
              {declineReasons.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
            <button type="button" disabled={busy} onClick={() => run(() => declineAgentAssignment(id, { version: assignment.version, reason: declineReason }), "Assignment declined.")} className="btn-secondary px-4 py-2 text-sm">
              Decline
            </button>
          </div>
        </section>
      )}

      {/* ACCEPTED -> Pickup */}
      {assignment.status === "ACCEPTED" && (
        <section className={`${agentCard} space-y-4`}>
          <h2 className="text-lg font-extrabold">Confirm package pickup</h2>
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" checked={pickupChecked} onChange={(e) => setPickupChecked(e.target.checked)} className="mt-1 h-4 w-4 accent-brand-orange" />
            <span>I confirm the sealed order package matches <strong>{assignment.orderNumber}</strong> and is physically in my custody.</span>
          </label>
          <label className="block text-sm font-semibold">
            Handoff note (optional)
            <input value={handoffNote} onChange={(e) => setHandoffNote(e.target.value)} maxLength={300} className={inputClass} />
          </label>
          <button type="button" disabled={busy || !pickupChecked} onClick={() => run(() => pickupAgentAssignment(id, { version: assignment.version, checklistConfirmed: true, note: handoffNote.trim() || undefined }), "Pickup confirmed. Order is now out for delivery.")} className="btn-primary w-full py-3 text-sm disabled:opacity-45">
            Confirm pickup & start delivery
          </button>
        </section>
      )}

      {/* PICKED_UP -> GPS, COD, Complete, Fail */}
      {assignment.status === "PICKED_UP" && (
        <>
          <section className={`${agentCard} space-y-3`}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold"><MapPin className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Location sharing</h2>
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Location sharing is optional and strictly explicit. Coordinates are visible only to the order owner and authorized administrators while out for delivery, and stop automatically upon completion, failure, or reassignment. Browser tabs may pause updates in the background.
            </p>
            {!assignment.tracking?.enabled ? (
              <p className="rounded-xl bg-gray-100 p-3 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">Live GPS tracking is disabled in this environment.</p>
            ) : (
              <div className="flex flex-wrap gap-3">
                {!sharing ? (
                  <button type="button" onClick={startGpsSharing} className="btn-primary inline-flex items-center gap-2 px-4 py-2.5 text-sm">
                    <Navigation className="h-4 w-4" aria-hidden="true" /> Start sharing location
                  </button>
                ) : (
                  <button type="button" onClick={stopGpsSharing} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white">
                    <Square className="h-4 w-4" aria-hidden="true" /> Stop sharing location
                  </button>
                )}
              </div>
            )}
            {geoStatus && <p role="status" className="text-xs font-medium text-gray-700 dark:text-gray-200">{geoStatus}</p>}
          </section>

          {unpaidCod && (
            <section className={`${agentCard} space-y-3`}>
              <h2 className="flex items-center gap-2 text-lg font-extrabold"><Banknote className="h-5 w-5 text-emerald-600" aria-hidden="true" /> Collect COD</h2>
              <p className="text-sm">Exact amount due: <strong>{priceText(assignment.payment.amountMinor)}</strong></p>
              {!assignment.features?.agentCodEnabled ? (
                <p className="rounded-xl bg-gray-100 p-3 text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">Agent COD recording is disabled in this environment.</p>
              ) : (
                <>
                  <label className="block text-xs font-semibold">
                    Receipt / voucher reference (optional)
                    <input value={codRef} onChange={(e) => setCodRef(e.target.value)} maxLength={120} className={inputClass} />
                  </label>
                  <button type="button" disabled={busy} onClick={() => run(() => collectAgentCod(id, { amountMinor: assignment.payment.amountMinor, reference: codRef.trim() || undefined }), "COD collection recorded.")} className="btn-secondary px-4 py-2.5 text-sm">
                    Record {priceText(assignment.payment.amountMinor)} collected
                  </button>
                </>
              )}
            </section>
          )}

          <section className={`${agentCard} space-y-3`}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold"><CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" /> Complete delivery</h2>
            {assignment.features?.proofCodeRequired && (
              <label className="block text-sm font-semibold">
                Customer's 6-digit delivery code
                <input inputMode="numeric" maxLength={6} value={proofCode} onChange={(e) => setProofCode(e.target.value.replace(/\D/g, ""))} placeholder="000000" className={inputClass} />
              </label>
            )}
            <button
              type="button"
              disabled={busy || (assignment.features?.proofCodeRequired && proofCode.length !== 6)}
              onClick={() => run(async () => {
                await stopGpsSharing();
                await completeAgentAssignment(id, { version: assignment.version, ...(proofCode && { code: proofCode }) });
              }, "Delivery marked completed.")}
              className="btn-primary w-full py-3 text-sm disabled:opacity-45"
            >
              Mark delivered
            </button>
          </section>

          <section className={`${agentCard} space-y-3`}>
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-red-700 dark:text-red-300"><XCircle className="h-5 w-5" aria-hidden="true" /> Report failed delivery</h2>
            <select value={failReason} onChange={(e) => setFailReason(e.target.value)} aria-label="Failure reason" className={inputClass}>
              {failureReasons.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
            <textarea value={failNote} onChange={(e) => setFailNote(e.target.value)} maxLength={300} rows={2} placeholder="Brief operational note (optional)" className="w-full rounded-xl border border-gray-300 bg-white p-3 text-sm dark:border-gray-700 dark:bg-gray-800" />
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={packageReturned} onChange={(e) => setPackageReturned(e.target.checked)} className="accent-brand-orange" />
              Package already returned to kitchen
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(async () => {
                await stopGpsSharing();
                await failAgentAssignment(id, { version: assignment.version, reason: failReason, note: failNote.trim() || undefined, packageReturned });
              }, "Failed delivery reported.")}
              className="rounded-xl border border-red-400 px-4 py-2.5 text-sm font-bold text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300"
            >
              Report failure
            </button>
          </section>
        </>
      )}
    </div>
  );
}
