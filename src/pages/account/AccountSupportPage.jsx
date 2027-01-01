import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { LifeBuoy, Plus } from "lucide-react";
import { accountCard, AccountPageHeader, EmptyState, ErrorState, LoadingSkeleton } from "@/components/account/AccountLayout";
import { createTicket, fetchOwnTicket, fetchOwnTickets, reopenTicket, replyOwnTicket } from "@/lib/engagement-api";
import { supportCategoryLabels, supportStatusLabels } from "@/lib/engagement-labels";

export function AccountSupportListPage() {
  const [state, setState] = useState({ pending: true });

  const load = useCallback((signal) => {
    fetchOwnTickets({ limit: 25 }, signal).then(
      (res) => { if (!signal?.aborted) setState({ rows: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title="Support Tickets"
        subtitle="Track your requests and message FOODBOX Support directly."
        action={
          <div className="flex flex-wrap gap-2">
            <Link to="/help" className="btn-secondary px-4 py-2 text-xs">Help Center</Link>
            <Link to="/account/support/new" className="btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs"><Plus className="h-4 w-4" aria-hidden="true" /> New ticket</Link>
          </div>
        }
      />
      {state.pending && <LoadingSkeleton lines={4} label="Loading tickets…" />}
      {state.error && <ErrorState message={state.error} onRetry={() => load()} />}
      {!state.pending && !state.error && (
        state.rows.length === 0 ? (
          <EmptyState icon={LifeBuoy} title="No support tickets yet" description="Create a ticket if you need help with an order, delivery, payment, or account." action={<Link to="/account/support/new" className="btn-primary text-sm">Create ticket</Link>} />
        ) : (
          <div className="space-y-3">
            {state.rows.map((t) => (
              <Link key={t.id} to={`/account/support/${t.id}`} className={`${accountCard} block transition hover:border-brand-orange`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs text-gray-500">{t.ticketRef} · {supportCategoryLabels[t.category] ?? t.category}</p>
                    <h2 className="font-extrabold">{t.subject}</h2>
                  </div>
                  <span className="rounded-full bg-gray-100 px-3 py-1 text-xs font-bold dark:bg-gray-800">{supportStatusLabels[t.status] ?? t.status}</span>
                </div>
              </Link>
            ))}
          </div>
        )
      )}
    </div>
  );
}

export function AccountSupportNewPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ subject: "", category: "order_issue", orderNumber: "", body: "" });
  const [notice, setNotice] = useState({});

  async function onSubmit(event) {
    event.preventDefault();
    setNotice({ busy: true });
    try {
      const ticket = await createTicket({
        subject: form.subject.trim(),
        category: form.category,
        body: form.body.trim(),
        ...(form.orderNumber.trim() && { orderNumber: form.orderNumber.trim().toUpperCase() }),
        operationKey: crypto.randomUUID(),
      });
      navigate(`/account/support/${ticket.id}`, { replace: true });
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AccountPageHeader title="New Support Ticket" subtitle="Never include passwords, OTPs, card numbers, or payment credentials." action={<Link to="/account/support" className="btn-secondary px-4 py-2 text-xs">Back</Link>} />
      {notice.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{notice.error}</p>}
      <form onSubmit={onSubmit} className={`${accountCard} space-y-4`}>
        <label className="block text-sm font-semibold">Category
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700">
            {Object.entries(supportCategoryLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold">Order reference (optional)
          <input value={form.orderNumber} placeholder="FBX-..." onChange={(e) => setForm({ ...form, orderNumber: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm font-mono dark:border-gray-700" />
        </label>
        <label className="block text-sm font-semibold">Subject
          <input required minLength={4} maxLength={160} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700" />
        </label>
        <label className="block text-sm font-semibold">Describe your issue
          <textarea required minLength={10} maxLength={4000} rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700" />
        </label>
        <button type="submit" disabled={Boolean(notice.busy)} className="btn-primary text-sm">{notice.busy ? "Submitting…" : "Submit ticket"}</button>
      </form>
    </div>
  );
}

export function AccountSupportDetailPage() {
  const { id } = useParams();
  const [state, setState] = useState({ pending: true });
  const [reply, setReply] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const [notice, setNotice] = useState({});

  const load = useCallback((signal) => {
    fetchOwnTicket(id, signal).then(
      (ticket) => { if (!signal?.aborted) setState({ ticket }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onReply(event) {
    event.preventDefault();
    setNotice({ busy: true });
    try {
      await replyOwnTicket(id, { body: reply.trim(), operationKey: crypto.randomUUID() });
      setReply("");
      setNotice({ message: "Reply sent." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function onReopen(event) {
    event.preventDefault();
    setNotice({ busy: true });
    try {
      await reopenTicket(id, reopenReason.trim());
      setReopenReason("");
      setNotice({ message: "Ticket reopened." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  if (state.pending) return <LoadingSkeleton lines={5} label="Loading ticket…" />;
  if (state.error) return <ErrorState message={state.error} onRetry={() => load()} />;
  const t = state.ticket;

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title={t.subject}
        subtitle={`${t.ticketRef} · ${supportStatusLabels[t.status] ?? t.status}${t.orderNumber ? ` · ${t.orderNumber}` : ""}`}
        action={<Link to="/account/support" className="btn-secondary px-4 py-2 text-xs">Back</Link>}
      />
      {notice.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{notice.error}</p>}
      {notice.message && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">{notice.message}</p>}

      <section className={`${accountCard} space-y-3`}>
        <h2 className="text-lg font-extrabold">Conversation</h2>
        <div className="space-y-3">
          {t.messages.map((m) => (
            <div key={m.id} className={`rounded-2xl p-4 text-sm ${m.authorRole === "STAFF" ? "bg-orange-50 dark:bg-orange-950/20" : "bg-gray-50 dark:bg-gray-800/70"}`}>
              <p className="text-xs font-bold">{m.authorRole === "STAFF" ? "FOODBOX Support" : "You"} · {new Date(m.createdAt).toLocaleString("en-IN")}</p>
              <p className="mt-1 whitespace-pre-wrap break-words">{m.body}</p>
            </div>
          ))}
        </div>
      </section>

      {t.status !== "CLOSED" ? (
        <form onSubmit={onReply} className={`${accountCard} space-y-3`}>
          <label className="block text-sm font-semibold">Add a reply
            <textarea required maxLength={4000} rows={3} value={reply} onChange={(e) => setReply(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700" />
          </label>
          <button type="submit" disabled={Boolean(notice.busy)} className="btn-primary text-sm">Send reply</button>
        </form>
      ) : (
        <form onSubmit={onReopen} className={`${accountCard} space-y-3`}>
          <label className="block text-sm font-semibold">Reopen reason
            <input required minLength={4} maxLength={300} value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700" />
          </label>
          <button type="submit" disabled={Boolean(notice.busy)} className="btn-primary text-sm">Reopen ticket</button>
        </form>
      )}
    </div>
  );
}
