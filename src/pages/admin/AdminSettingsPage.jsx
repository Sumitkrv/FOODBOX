import { useCallback, useEffect, useState } from "react";
import {
  adminCard, adminInput, AdminPageHeader, adminPrimaryBtn, ErrorState, LoadingSkeleton, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { fetchBusinessSettings, fetchOperationsHealth, updateBusinessSettings } from "@/lib/admin-api";

export default function AdminSettingsPage() {
  const [settings, setSettings] = useState(null);
  const [health, setHealth] = useState(null);
  const [form, setForm] = useState(null);
  const [reason, setReason] = useState("");
  const [state, setState] = useState({ pending: true });
  const [notice, setNotice] = useState({});

  const load = useCallback((signal) => {
    Promise.all([fetchBusinessSettings(signal), fetchOperationsHealth(signal)]).then(
      ([s, h]) => {
        if (signal?.aborted) return;
        setSettings(s);
        setHealth(h);
        setForm({
          displayName: s.displayName ?? "FOODBOX",
          legalBusinessName: s.legalBusinessName ?? "",
          invoiceAddress: s.invoiceAddress ?? "",
          gstReference: s.gstReference ?? "",
          supportEmail: s.supportEmail ?? "",
          supportPhone: s.supportPhone ?? "",
          defaultLowStockThreshold: s.defaultLowStockThreshold ?? "",
          selectionDeadlineHoursBefore: s.selectionDeadlineHoursBefore ?? 24,
          cancellationCutoffMinutes: s.cancellationCutoffMinutes ?? 0,
          deliveryPolicyNote: s.deliveryPolicyNote ?? "",
          cancellationPolicyNote: s.cancellationPolicyNote ?? "",
        });
        setState({});
      },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onSave(event) {
    event.preventDefault();
    if (!settings || !form) return;
    setNotice({ busy: true });
    try {
      const updated = await updateBusinessSettings({
        version: settings.version,
        reason: reason.trim(),
        displayName: form.displayName.trim(),
        legalBusinessName: form.legalBusinessName.trim() || null,
        invoiceAddress: form.invoiceAddress.trim() || null,
        gstReference: form.gstReference.trim() || null,
        supportEmail: form.supportEmail.trim() || null,
        supportPhone: form.supportPhone.trim() || null,
        defaultLowStockThreshold: form.defaultLowStockThreshold === "" ? null : Number(form.defaultLowStockThreshold),
        selectionDeadlineHoursBefore: Number(form.selectionDeadlineHoursBefore),
        cancellationCutoffMinutes: Number(form.cancellationCutoffMinutes),
        deliveryPolicyNote: form.deliveryPolicyNote.trim() || null,
        cancellationPolicyNote: form.cancellationPolicyNote.trim() || null,
      });
      setSettings(updated);
      setReason("");
      setNotice({ message: `Settings saved (version ${updated.version}).` });
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  if (state.pending) return <LoadingSkeleton rows={6} label="Loading business settings…" />;
  if (state.error) return <ErrorState message={state.error} onRetry={() => load()} />;

  const caps = settings?.runtimeCapabilities ?? {};

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Business Settings"
        subtitle="Versioned operational preferences. Secrets, database URIs, payment keys, and webhook secrets are managed strictly via server environment variables."
      />

      {notice.error && <ErrorState message={notice.error} />}
      {notice.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice.message}</p>}

      <section className={adminCard}>
        <h2 className="font-semibold text-white">Runtime Capabilities & Health (read-only)</h2>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          <StatusBadge label={`DB: ${health?.database ?? "unknown"}`} tone={health?.database === "connected" ? "emerald" : "red"} />
          <StatusBadge label={`Payments: ${caps.paymentsMode}`} tone={caps.onlinePaymentsEnabled ? "emerald" : "slate"} />
          <StatusBadge label={`COD: ${caps.codEnabled ? "on" : "off"}`} tone={caps.codEnabled ? "emerald" : "slate"} />
          <StatusBadge label={`Tax config: ${caps.taxConfigured ? "set" : "missing"}`} tone={caps.taxConfigured ? "emerald" : "amber"} />
          <StatusBadge label={`Email: ${caps.emailMode}`} />
          <StatusBadge label={`Reports: ${caps.adminReportsEnabled ? "on" : "off"}`} tone={caps.adminReportsEnabled ? "emerald" : "slate"} />
          <StatusBadge label={`GPS Tracking: ${caps.deliveryTrackingEnabled ? "on" : "off"}`} />
          <StatusBadge label={`Proof Codes: ${caps.deliveryProofCodeEnabled ? "on" : "off"}`} />
        </div>
        {health && (
          <p className="mt-3 text-xs text-slate-400">
            Exhausted jobs — Payment: {health.jobs.paymentExhausted} · Subscription: {health.jobs.subscriptionExhausted}
          </p>
        )}
      </section>

      {form && (
        <form onSubmit={onSave} className={`${adminCard} space-y-4`}>
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-white">Editable business profile (version {settings.version})</h2>
            <span className="text-xs text-slate-400">INR · Asia/Kolkata</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs text-slate-300">Display name
              <input required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
            <label className="text-xs text-slate-300">Legal business name (optional)
              <input value={form.legalBusinessName} onChange={(e) => setForm({ ...form, legalBusinessName: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
            <label className="text-xs text-slate-300">Support email (optional)
              <input type="email" value={form.supportEmail} onChange={(e) => setForm({ ...form, supportEmail: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
            <label className="text-xs text-slate-300">Support phone (+E.164, optional)
              <input value={form.supportPhone} onChange={(e) => setForm({ ...form, supportPhone: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
            <label className="text-xs text-slate-300">GST reference (optional — do not invent)
              <input value={form.gstReference} onChange={(e) => setForm({ ...form, gstReference: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
            <label className="text-xs text-slate-300">Default low-stock threshold (optional)
              <input type="number" min={0} value={form.defaultLowStockThreshold} onChange={(e) => setForm({ ...form, defaultLowStockThreshold: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
            <label className="text-xs text-slate-300">Subscription selection deadline (hours before)
              <input type="number" min={1} max={168} value={form.selectionDeadlineHoursBefore} onChange={(e) => setForm({ ...form, selectionDeadlineHoursBefore: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
            <label className="text-xs text-slate-300">Order cancellation cutoff (minutes before slot)
              <input type="number" min={0} max={10080} value={form.cancellationCutoffMinutes} onChange={(e) => setForm({ ...form, cancellationCutoffMinutes: e.target.value })} className={`${adminInput} mt-1`} />
            </label>
          </div>
          <label className="block text-xs text-slate-300">Verified invoice address (optional)
            <textarea rows={2} value={form.invoiceAddress} onChange={(e) => setForm({ ...form, invoiceAddress: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="block text-xs text-slate-300">Delivery policy note (optional)
            <textarea rows={2} value={form.deliveryPolicyNote} onChange={(e) => setForm({ ...form, deliveryPolicyNote: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="block text-xs text-slate-300">Cancellation policy note (optional)
            <textarea rows={2} value={form.cancellationPolicyNote} onChange={(e) => setForm({ ...form, cancellationPolicyNote: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="block text-xs text-slate-300">Reason for change (required, audited)
            <input required minLength={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className={`${adminInput} mt-1`} />
          </label>
          <button type="submit" disabled={Boolean(notice.busy)} className={adminPrimaryBtn}>
            {notice.busy ? "Saving…" : "Save settings"}
          </button>
        </form>
      )}
    </div>
  );
}
