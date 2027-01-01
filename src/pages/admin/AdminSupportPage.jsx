import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  adminCard, adminInput, AdminPageHeader, adminPrimaryBtn, adminSecondaryBtn, EmptyState, EntityDetailDrawer,
  ErrorState, LoadingSkeleton, Pagination, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import {
  fetchAdminTicket, fetchAdminTickets, noteAdminTicket, replyAdminTicket, transitionAdminTicket,
} from "@/lib/engagement-api";
import { supportCategoryLabels, supportPriorityLabels, supportStatusLabels } from "@/lib/engagement-labels";

const prioTone = (p) => (p === "urgent" || p === "high" ? "red" : p === "medium" ? "amber" : "slate");

export default function AdminSupportPage() {
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ pending: true });
  const [selected, setSelected] = useState(null);
  const [replyText, setReplyText] = useState("");
  const [noteText, setNoteText] = useState("");
  const [nextStatus, setNextStatus] = useState("RESOLVED");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState({});

  const load = useCallback((signal) => {
    fetchAdminTickets({ status, category, q: q.trim(), page, limit: 25 }, signal).then(
      (res) => { if (!signal?.aborted) setList({ rows: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setList({ error: err.message }); },
    );
  }, [status, category, q, page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function openTicket(id) {
    setNotice({});
    try {
      setSelected(await fetchAdminTicket(id));
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function sendReply(event) {
    event.preventDefault();
    if (!selected) return;
    setNotice({ busy: true });
    try {
      await replyAdminTicket(selected.id, { body: replyText.trim(), operationKey: crypto.randomUUID() });
      setReplyText("");
      setSelected(await fetchAdminTicket(selected.id));
      setNotice({ message: "Public reply sent and customer notified." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function sendNote(event) {
    event.preventDefault();
    if (!selected) return;
    setNotice({ busy: true });
    try {
      await noteAdminTicket(selected.id, { body: noteText.trim(), operationKey: crypto.randomUUID() });
      setNoteText("");
      setSelected(await fetchAdminTicket(selected.id));
      setNotice({ message: "Private internal note added (not visible to customer)." });
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function doTransition(event) {
    event.preventDefault();
    if (!selected) return;
    setNotice({ busy: true });
    try {
      await transitionAdminTicket(selected.id, { version: selected.version, status: nextStatus, reason: reason.trim() });
      setReason("");
      setSelected(await fetchAdminTicket(selected.id));
      setNotice({ message: `Ticket moved to ${nextStatus}.` });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Support Ticket Queue"
        subtitle="Internal notes are strictly separated from customer-visible replies. Resolving a ticket never triggers automatic refunds or order cancellations."
      />

      <div className={`${adminCard} flex flex-wrap items-center gap-3`}>
        <label className="sr-only" htmlFor="sup-q">Search tickets</label>
        <input id="sup-q" type="search" placeholder="Search ref or subject…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className={`${adminInput} max-w-xs`} />
        <label className="sr-only" htmlFor="sup-status">Status</label>
        <select id="sup-status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All statuses</option>
          {Object.entries(supportStatusLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <label className="sr-only" htmlFor="sup-cat">Category</label>
        <select id="sup-cat" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All categories</option>
          {Object.entries(supportCategoryLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </div>

      {notice.error && <ErrorState message={notice.error} />}
      {notice.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice.message}</p>}
      {list.pending && <LoadingSkeleton rows={4} label="Loading tickets…" />}
      {list.error && <ErrorState message={list.error} onRetry={() => load()} />}

      {!list.pending && !list.error && (
        list.rows.length === 0 ? <EmptyState message="No support tickets match these filters." /> : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/80">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Ticket</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {list.rows.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{t.subject}</p>
                      <p className="font-mono text-xs text-slate-400">{t.ticketRef} · {t.customer?.name ?? "Customer"}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-300">{supportCategoryLabels[t.category] ?? t.category}</td>
                    <td className="px-4 py-3"><StatusBadge label={supportPriorityLabels[t.priority] ?? t.priority} tone={prioTone(t.priority)} /></td>
                    <td className="px-4 py-3"><StatusBadge label={supportStatusLabels[t.status] ?? t.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => openTicket(t.id)} className={adminSecondaryBtn}>Open</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <Pagination meta={list.meta} onPage={setPage} />

      <EntityDetailDrawer open={Boolean(selected)} title={selected ? `${selected.ticketRef}: ${selected.subject}` : ""} onClose={() => setSelected(null)}>
        {selected && (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <StatusBadge label={supportStatusLabels[selected.status] ?? selected.status} />
              <StatusBadge label={supportPriorityLabels[selected.priority] ?? selected.priority} tone={prioTone(selected.priority)} />
              {selected.orderNumber && (
                <Link to={`/admin/orders/${selected.orderNumber}`} className="font-mono text-brand-orange hover:underline">{selected.orderNumber}</Link>
              )}
            </div>

            <div className="space-y-2">
              {selected.messages.map((m) => (
                <div key={m.id} className={`rounded-xl border p-3 text-xs ${m.internal ? "border-amber-800/70 bg-amber-950/30 text-amber-100" : m.authorRole === "STAFF" ? "border-orange-900/50 bg-orange-950/20" : "border-slate-700 bg-slate-800/60"}`}>
                  <p className="font-bold">{m.internal ? "INTERNAL STAFF NOTE" : m.authorRole === "STAFF" ? `${m.authorName} (Public Reply)` : m.authorName} · {new Date(m.createdAt).toLocaleString("en-IN")}</p>
                  <p className="mt-1 whitespace-pre-wrap">{m.body}</p>
                </div>
              ))}
            </div>

            <form onSubmit={sendReply} className="space-y-2 border-t border-slate-800 pt-3">
              <label className="block text-xs font-semibold text-slate-300">Public reply (customer notified)
                <textarea required rows={2} value={replyText} onChange={(e) => setReplyText(e.target.value)} className={`${adminInput} mt-1`} />
              </label>
              <button type="submit" disabled={Boolean(notice.busy)} className={adminPrimaryBtn}>Send public reply</button>
            </form>

            <form onSubmit={sendNote} className="space-y-2 border-t border-slate-800 pt-3">
              <label className="block text-xs font-semibold text-amber-200">Private internal note (never visible to customer)
                <textarea required rows={2} value={noteText} onChange={(e) => setNoteText(e.target.value)} className={`${adminInput} mt-1`} />
              </label>
              <button type="submit" disabled={Boolean(notice.busy)} className={adminSecondaryBtn}>Save internal note</button>
            </form>

            <form onSubmit={doTransition} className="space-y-2 border-t border-slate-800 pt-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-slate-300">Move status
                  <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value)} className={`${adminInput} mt-1`}>
                    {Object.entries(supportStatusLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-slate-300">Reason
                  <input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} className={`${adminInput} mt-1`} />
                </label>
              </div>
              <button type="submit" disabled={Boolean(notice.busy)} className={adminSecondaryBtn}>Update status</button>
            </form>
          </div>
        )}
      </EntityDetailDrawer>
    </div>
  );
}
