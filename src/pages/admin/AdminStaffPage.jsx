import { useCallback, useEffect, useState } from "react";
import {
  adminCard, adminInput, AdminPageHeader, adminPrimaryBtn, adminSecondaryBtn, ConfirmActionDialog, EmptyState,
  ErrorState, LoadingSkeleton, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { createStaff, deactivateStaff, fetchStaff, reauthPassword, updateStaffPermissions } from "@/lib/admin-api";
import { staffProfileLabels } from "@/lib/admin-labels";

export default function AdminStaffPage() {
  const [state, setState] = useState({ pending: true });
  const [notice, setNotice] = useState({});
  const [createForm, setCreateForm] = useState({ name: "", email: "", password: "", profile: "OPERATIONS_MANAGER", title: "" });
  const [editTarget, setEditTarget] = useState(null);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [reason, setReason] = useState("");
  const [passwordPrompt, setPasswordPrompt] = useState("");

  const load = useCallback((signal) => {
    fetchStaff(signal).then(
      (rows) => { if (!signal?.aborted) setState({ rows }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onCreate(event) {
    event.preventDefault();
    setNotice({ busy: true });
    try {
      await createStaff({
        name: createForm.name.trim(),
        email: createForm.email.trim(),
        password: createForm.password,
        profile: createForm.profile,
        ...(createForm.title.trim() && { title: createForm.title.trim() }),
      });
      setCreateForm({ name: "", email: "", password: "", profile: "OPERATIONS_MANAGER", title: "" });
      setNotice({ message: "Staff account provisioned with assigned profile." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function onSavePermissions() {
    if (!editTarget) return;
    setNotice({ busy: true });
    try {
      if (passwordPrompt) await reauthPassword(passwordPrompt);
      await updateStaffPermissions(editTarget.id, {
        version: editTarget.version,
        profile: editTarget.nextProfile,
        reason: reason.trim(),
      });
      setEditTarget(null);
      setReason("");
      setPasswordPrompt("");
      setNotice({ message: "Staff permissions updated and active sessions revoked." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function onDeactivate() {
    if (!deactivateTarget) return;
    setNotice({ busy: true });
    try {
      if (passwordPrompt) await reauthPassword(passwordPrompt);
      await deactivateStaff(deactivateTarget.id, { version: deactivateTarget.version, reason: reason.trim() });
      setDeactivateTarget(null);
      setReason("");
      setPasswordPrompt("");
      setNotice({ message: "Staff account deactivated and active sessions revoked." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Staff & Permissions"
        subtitle="Deny-by-default administrative profiles. Self-escalation and removing the last active OWNER are blocked server-side."
      />

      <form onSubmit={onCreate} className={`${adminCard} space-y-4`}>
        <h2 className="font-semibold text-white">Provision staff account</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs text-slate-300">Name
            <input required value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="text-xs text-slate-300">Email
            <input type="email" required value={createForm.email} onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="text-xs text-slate-300">Initial password
            <input type="password" required minLength={12} value={createForm.password} onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="text-xs text-slate-300">Permission profile
            <select value={createForm.profile} onChange={(e) => setCreateForm({ ...createForm, profile: e.target.value })} className={`${adminInput} mt-1`}>
              {Object.entries(staffProfileLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-300">Title (optional)
            <input value={createForm.title} onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
        </div>
        <button type="submit" disabled={Boolean(notice.busy)} className={adminPrimaryBtn}>Provision staff</button>
      </form>

      {notice.error && <ErrorState message={notice.error} />}
      {notice.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice.message}</p>}

      {state.pending && <LoadingSkeleton rows={3} label="Loading staff…" />}
      {state.error && <ErrorState message={state.error} onRetry={() => load()} />}

      {!state.pending && !state.error && (
        state.rows.length === 0 ? <EmptyState message="No staff accounts found." /> : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/80">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Staff member</th>
                  <th className="px-4 py-3">Profile</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Permissions</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {state.rows.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{m.name}</p>
                      <p className="text-xs text-slate-400">{m.email}</p>
                    </td>
                    <td className="px-4 py-3">{staffProfileLabels[m.profile] ?? m.profile ?? "Unassigned"}</td>
                    <td className="px-4 py-3">
                      <StatusBadge label={m.active ? "Active" : "Inactive"} tone={m.active ? "emerald" : "red"} />
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-400">{m.permissions.length} granted</td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <button type="button" onClick={() => { setEditTarget({ ...m, nextProfile: m.profile ?? "READ_ONLY_ANALYST" }); setReason(""); setPasswordPrompt(""); }} className={adminSecondaryBtn}>Edit</button>
                        {m.active && (
                          <button type="button" onClick={() => { setDeactivateTarget(m); setReason(""); setPasswordPrompt(""); }} className={adminSecondaryBtn}>Deactivate</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <ConfirmActionDialog
        open={Boolean(editTarget)}
        title="Update staff permission profile"
        message="Changing permissions immediately revokes this staff member's active sessions."
        confirmLabel="Save permissions"
        busy={Boolean(notice.busy)}
        onConfirm={onSavePermissions}
        onCancel={() => setEditTarget(null)}
      >
        {editTarget && (
          <div className="space-y-3">
            <label className="block text-xs text-slate-300">Profile
              <select value={editTarget.nextProfile} onChange={(e) => setEditTarget({ ...editTarget, nextProfile: e.target.value })} className={`${adminInput} mt-1`}>
                {Object.entries(staffProfileLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </label>
            <label className="block text-xs text-slate-300">Reason (required)
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={2} className={`${adminInput} mt-1`} />
            </label>
            <label className="block text-xs text-slate-300">Your password (required when granting OWNER / admin privileges)
              <input type="password" value={passwordPrompt} onChange={(e) => setPasswordPrompt(e.target.value)} className={`${adminInput} mt-1`} />
            </label>
          </div>
        )}
      </ConfirmActionDialog>

      <ConfirmActionDialog
        open={Boolean(deactivateTarget)}
        title="Deactivate staff account"
        message="Deactivating suspends sign-in and revokes all active sessions immediately."
        confirmLabel="Confirm deactivation"
        busy={Boolean(notice.busy)}
        onConfirm={onDeactivate}
        onCancel={() => setDeactivateTarget(null)}
      >
        <div className="space-y-3">
          <label className="block text-xs text-slate-300">Reason (required)
            <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={2} className={`${adminInput} mt-1`} />
          </label>
          <label className="block text-xs text-slate-300">Your password (required for reauthentication)
            <input type="password" value={passwordPrompt} onChange={(e) => setPasswordPrompt(e.target.value)} className={`${adminInput} mt-1`} />
          </label>
        </div>
      </ConfirmActionDialog>
    </div>
  );
}
