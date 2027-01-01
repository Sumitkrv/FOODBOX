import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import {
  adminCard, adminInput, AdminPageHeader, adminPrimaryBtn, adminSecondaryBtn, EmptyState, ErrorState,
  LoadingSkeleton, Pagination, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { createReport, downloadReportBlob, fetchReports } from "@/lib/admin-api";
import { reportStatusLabels, reportTypeLabels } from "@/lib/admin-labels";
import { saveFile } from "@/lib/download";

export default function AdminReportsPage() {
  const [form, setForm] = useState({ type: "orders", from: "", to: "", purpose: "" });
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ pending: true });
  const [state, setState] = useState({});

  const load = useCallback((signal) => {
    fetchReports({ page, limit: 20 }, signal).then(
      (res) => { if (!signal?.aborted) setList({ rows: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setList({ error: err.message }); },
    );
  }, [page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onCreate(event) {
    event.preventDefault();
    setState({ busy: true });
    try {
      const report = await createReport({ ...form, format: "csv" });
      setState({ message: `Generated ${report.reportRef} (${report.rowCount} rows).` });
      setForm((prev) => ({ ...prev, purpose: "" }));
      load();
    } catch (err) {
      setState({ error: err.message });
    }
  }

  async function onDownload(report) {
    setState({ busyId: report.id });
    try {
      const blob = await downloadReportBlob(report.id);
      saveFile(blob, `FOODBOX-${report.reportRef}-${report.type}.csv`);
      setState({ message: `Download started for ${report.reportRef}.` });
    } catch (err) {
      setState({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Business Reports"
        subtitle="Private CSV exports with formula-injection neutralization, strict column allowlists, report-specific permissions, and short TTL expiry."
      />

      <form onSubmit={onCreate} className={`${adminCard} space-y-4`}>
        <h2 className="font-semibold text-white">Generate CSV report</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-medium text-slate-300">Report type
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className={`${adminInput} mt-1`}>
              {Object.entries(reportTypeLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-300">Start date (IST)
            <input type="date" required value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="text-xs font-medium text-slate-300">End date (IST)
            <input type="date" required value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="text-xs font-medium text-slate-300">Export purpose
            <input type="text" required minLength={5} maxLength={300} placeholder="Monthly reconciliation…" value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
        </div>
        <button type="submit" disabled={Boolean(state.busy)} className={adminPrimaryBtn}>
          {state.busy ? "Generating…" : "Generate private CSV"}
        </button>
      </form>

      {state.error && <ErrorState message={state.error} />}
      {state.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{state.message}</p>}

      {list.pending && <LoadingSkeleton rows={4} label="Loading reports…" />}
      {list.error && <ErrorState message={list.error} onRetry={() => load()} />}

      {!list.pending && !list.error && (
        list.rows.length === 0 ? (
          <EmptyState message="No reports have been generated yet." />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/80">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Rows</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Expires</th>
                  <th className="px-4 py-3 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {list.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-mono text-xs">{r.reportRef}</td>
                    <td className="px-4 py-3">{reportTypeLabels[r.type] ?? r.type}</td>
                    <td className="px-4 py-3 tabular-nums">{r.rowCount}{r.truncated ? "+" : ""}</td>
                    <td className="px-4 py-3"><StatusBadge label={reportStatusLabels[r.status] ?? r.status} tone={r.status === "READY" ? "emerald" : "slate"} /></td>
                    <td className="px-4 py-3 text-xs text-slate-400">{new Date(r.expiresAt).toLocaleString("en-IN")}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" disabled={r.status !== "READY" || state.busyId === r.id} onClick={() => onDownload(r)} className={adminSecondaryBtn}>
                        <Download className="h-4 w-4" aria-hidden="true" /> CSV
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <Pagination meta={list.meta} onPage={setPage} />
    </div>
  );
}
