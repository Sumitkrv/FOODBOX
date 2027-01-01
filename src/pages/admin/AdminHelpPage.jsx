import { useCallback, useEffect, useState } from "react";
import {
  adminCard, adminInput, AdminPageHeader, adminPrimaryBtn, adminSecondaryBtn, EmptyState, ErrorState,
  LoadingSkeleton, Pagination, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { createHelpArticle, fetchAdminHelp, publishHelpArticle } from "@/lib/engagement-api";
import { helpCategoryLabels, helpStatusLabels } from "@/lib/engagement-labels";

export default function AdminHelpPage() {
  const [page, setPage] = useState(1);
  const [list, setList] = useState({ pending: true });
  const [form, setForm] = useState({ title: "", slug: "", category: "getting_started", summary: "", body: "" });
  const [notice, setNotice] = useState({});

  const load = useCallback((signal) => {
    fetchAdminHelp({ page, limit: 20 }, signal).then(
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
    setNotice({ busy: true });
    try {
      await createHelpArticle({
        title: form.title.trim(),
        slug: form.slug.trim().toLowerCase(),
        category: form.category,
        ...(form.summary.trim() && { summary: form.summary.trim() }),
        body: form.body.trim(),
      });
      setForm({ title: "", slug: "", category: "getting_started", summary: "", body: "" });
      setNotice({ message: "Draft help article created." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function onPublish(article) {
    setNotice({ busy: true });
    try {
      await publishHelpArticle(article.id, article.version);
      setNotice({ message: `Published "${article.title}".` });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Help Center Articles"
        subtitle="Only published articles appear at /help. Never invent refund policies, tax claims, or unverified contact details."
      />

      <form onSubmit={onCreate} className={`${adminCard} space-y-4`}>
        <h2 className="font-semibold text-white">Create draft article</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-slate-300">Title
            <input required minLength={3} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="text-xs text-slate-300">Slug
            <input required minLength={3} placeholder="how-ordering-works" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} className={`${adminInput} mt-1`} />
          </label>
          <label className="text-xs text-slate-300">Category
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={`${adminInput} mt-1`}>
              {Object.entries(helpCategoryLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
        </div>
        <label className="block text-xs text-slate-300">Summary (optional)
          <input value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} className={`${adminInput} mt-1`} />
        </label>
        <label className="block text-xs text-slate-300">Body (plain text; rendered safely without HTML injection)
          <textarea required minLength={10} rows={4} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} className={`${adminInput} mt-1`} />
        </label>
        <button type="submit" disabled={Boolean(notice.busy)} className={adminPrimaryBtn}>Save draft</button>
      </form>

      {notice.error && <ErrorState message={notice.error} />}
      {notice.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice.message}</p>}
      {list.pending && <LoadingSkeleton rows={4} label="Loading help articles…" />}
      {list.error && <ErrorState message={list.error} onRetry={() => load()} />}

      {!list.pending && !list.error && (
        list.rows.length === 0 ? <EmptyState message="No help articles created yet." /> : (
          <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/80">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Title</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {list.rows.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{a.title}</p>
                      <p className="font-mono text-xs text-slate-400">{a.slug}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-300">{helpCategoryLabels[a.category] ?? a.category}</td>
                    <td className="px-4 py-3"><StatusBadge label={helpStatusLabels[a.status] ?? a.status} tone={a.status === "published" ? "emerald" : "slate"} /></td>
                    <td className="px-4 py-3 text-right">
                      {a.status === "draft" && (
                        <button type="button" disabled={Boolean(notice.busy)} onClick={() => onPublish(a)} className={adminSecondaryBtn}>Publish</button>
                      )}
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
