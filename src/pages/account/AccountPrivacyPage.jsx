import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, ShieldAlert, ShieldCheck } from "lucide-react";
import { accountCard, AccountPageHeader } from "@/components/account/AccountLayout";
import { useAuth } from "@/context/auth-context";
import {
  cancelClosureRequest, closureBlockerLabels, createDataExport, downloadDataExport, fetchCurrentClosure, fetchDashboard,
  reauthenticatePassword, requestAccountClosure,
} from "@/lib/account-api";
import { closingText } from "@/lib/delivery-labels";

const inputClass = "mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-800";

export default function AccountPrivacyPage() {
  const { user } = useAuth();
  const client = useQueryClient();

  const dashQuery = useQuery({ queryKey: ["private", user.id, "dashboard"], queryFn: ({ signal }) => fetchDashboard(signal) });
  const closureQuery = useQuery({ queryKey: ["private", user.id, "closure"], queryFn: ({ signal }) => fetchCurrentClosure(signal) });

  const [password, setPassword] = useState("");
  const [reauthUntil, setReauthUntil] = useState(null);
  const [exportRecord, setExportRecord] = useState(null);
  const [closureReason, setClosureReason] = useState("");
  const [closureConfirm, setClosureConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const features = dashQuery.data?.features;
  const closure = closureQuery.data;
  const openClosure = closure && ["REQUESTED", "BLOCKED", "READY_FOR_REVIEW"].includes(closure.status);
  const hasPassword = user?.signInMethods?.includes("password");

  async function handleReauth(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const proof = await reauthenticatePassword(password);
      setReauthUntil(proof.expiresAt);
      setPassword("");
      setNotice(`Identity confirmed until ${closingText(proof.expiresAt)} IST.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleExport() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const record = await createDataExport();
      setExportRecord(record);
      setNotice("Your personal data export is ready to download.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload() {
    if (!exportRecord?.id) return;
    setBusy(true);
    setError("");
    try {
      const blob = await downloadDataExport(exportRecord.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `foodbox-data-${exportRecord.id}.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleClosureRequest(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await requestAccountClosure({ confirm: closureConfirm, reason: closureReason.trim() || undefined });
      client.setQueryData(["private", user.id, "closure"], result);
      setClosureConfirm(false);
      setClosureReason("");
      setNotice(result.status === "BLOCKED"
        ? "Closure request recorded, but unresolved obligations must be completed first."
        : "Account closure request submitted for review.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelClosure() {
    if (!closure?.id) return;
    setBusy(true);
    setError("");
    try {
      const result = await cancelClosureRequest(closure.id);
      client.setQueryData(["private", user.id, "closure"], result);
      setNotice("Closure request cancelled.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title="Privacy & Account Data"
        subtitle="Request a private export of your account data or submit a reviewable account closure request."
      />

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{notice}</p>}

      {/* Step 1: Recent reauthentication */}
      <section className={`${accountCard} space-y-4`}>
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden="true" /> Recent verification
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Data exports and account closure requests require a fresh password confirmation.
          {reauthUntil && <strong> Verified until {closingText(reauthUntil)} IST.</strong>}
        </p>
        {!hasPassword ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
            This account signs in with Google only. Password reauthentication is unavailable.
          </p>
        ) : (
          <form onSubmit={handleReauth} className="flex flex-wrap items-end gap-3">
            <label className="flex-1 text-sm font-semibold">
              Current password
              <input required type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
            </label>
            <button type="submit" disabled={busy} className="btn-secondary min-h-11 px-5 text-sm">Verify identity</button>
          </form>
        )}
      </section>

      {/* Personal data export */}
      <section className={`${accountCard} space-y-4`}>
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <Download className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Personal data export
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Downloads an allowlisted JSON file of your profile, preferences, addresses, order history, subscription history, and normalized payment summaries.
          Password hashes, tokens, secrets, and raw gateway payloads are always excluded.
        </p>
        {features && !features.dataExportEnabled ? (
          <p className="rounded-xl bg-gray-100 p-3 text-sm text-gray-700 dark:bg-gray-800 dark:text-gray-300">
            Personal data exports are currently disabled in this environment (`ACCOUNT_DATA_EXPORT_ENABLED=false`).
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy} onClick={handleExport} className="btn-primary px-5 py-2.5 text-sm disabled:opacity-45">
              Prepare data export
            </button>
            {exportRecord?.status === "READY" && (
              <button type="button" disabled={busy} onClick={handleDownload} className="btn-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm">
                <Download className="h-4 w-4" aria-hidden="true" /> Download JSON ({Math.ceil(exportRecord.sizeBytes / 1024)} KB)
              </button>
            )}
          </div>
        )}
      </section>

      {/* Account closure request */}
      <section className={`${accountCard} space-y-4`}>
        <h2 className="flex items-center gap-2 text-lg font-extrabold text-red-700 dark:text-red-300">
          <ShieldAlert className="h-5 w-5" aria-hidden="true" /> Close account
        </h2>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Account closure is never an immediate hard delete. FOODBOX checks for active orders, open checkouts, pending payments/refunds, and active subscriptions before queueing a reviewable closure request.
        </p>

        {closure && (
          <div className="rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm dark:border-gray-700 dark:bg-gray-800/70">
            <p>Latest request status: <strong>{closure.status.replaceAll("_", " ")}</strong></p>
            {closure.blockers?.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-red-700 dark:text-red-300">
                {closure.blockers.map((code) => <li key={code}>{closureBlockerLabels[code] ?? code}</li>)}
              </ul>
            )}
            {openClosure && (
              <button type="button" disabled={busy} onClick={handleCancelClosure} className="btn-secondary mt-3 px-4 py-2 text-xs">
                Cancel closure request
              </button>
            )}
          </div>
        )}

        {features && !features.accountClosureEnabled ? (
          <p className="rounded-xl bg-gray-100 p-3 text-sm text-gray-700 dark:bg-gray-800 dark:text-gray-300">
            Account closure requests are currently disabled in this environment (`ACCOUNT_CLOSURE_ENABLED=false`).
          </p>
        ) : !openClosure && (
          <form onSubmit={handleClosureRequest} className="space-y-3">
            <label className="block text-sm font-semibold">
              Reason (optional)
              <textarea value={closureReason} onChange={(e) => setClosureReason(e.target.value)} maxLength={500} rows={3} className="mt-1 w-full rounded-xl border border-gray-300 bg-white p-3 text-sm dark:border-gray-700 dark:bg-gray-800" />
            </label>
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" checked={closureConfirm} onChange={(e) => setClosureConfirm(e.target.checked)} className="mt-1 h-4 w-4 accent-red-600" />
              <span>I understand that closing my account requires settling active orders, payments, refunds, and subscriptions first.</span>
            </label>
            <button type="submit" disabled={busy || !closureConfirm} className="rounded-xl bg-red-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-45">
              Request account closure
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
