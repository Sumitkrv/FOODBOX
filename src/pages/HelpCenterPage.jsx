import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { HelpCircle, Search } from "lucide-react";
import PageHero from "@/components/ui/PageHero";
import { fetchHelpArticles } from "@/lib/engagement-api";
import { helpCategoryLabels } from "@/lib/engagement-labels";

export default function HelpCenterPage() {
  const [category, setCategory] = useState("");
  const [q, setQ] = useState("");
  const [state, setState] = useState({ pending: true });
  const [selected, setSelected] = useState(null);

  const load = useCallback((signal) => {
    fetchHelpArticles({ category, q: q.trim() }, signal).then(
      (rows) => { if (!signal?.aborted) setState({ rows }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, [category, q]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  return (
    <div className="min-h-screen bg-brand-cream pb-20 dark:bg-gray-950 dark:text-gray-100">
      <PageHero title="Help Center" subtitle="Search published guides and answers for orders, boxes, delivery, and accounts." breadcrumbs={[{ label: "Help" }]} />
      <div className="mx-auto max-w-5xl space-y-6 px-4 pt-8 sm:px-6">
        <div className="card-base flex flex-wrap items-center gap-3 p-4">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <label className="sr-only" htmlFor="help-search">Search help articles</label>
            <input
              id="help-search"
              type="search"
              value={q}
              onChange={(e) => { setQ(e.target.value); setSelected(null); }}
              placeholder="Search help articles…"
              className="w-full rounded-xl border border-gray-300 bg-transparent py-2.5 pl-9 pr-3 text-sm dark:border-gray-700"
            />
          </div>
          <label className="sr-only" htmlFor="help-cat">Filter by category</label>
          <select id="help-cat" value={category} onChange={(e) => { setCategory(e.target.value); setSelected(null); }} className="rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm dark:border-gray-700 dark:bg-gray-900">
            <option value="">All categories</option>
            {Object.entries(helpCategoryLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <Link to="/account/support/new" className="btn-primary text-sm">Open a ticket</Link>
        </div>

        {state.pending && <p role="status" className="text-sm text-gray-600 dark:text-gray-300">Loading published articles…</p>}
        {state.error && <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">{state.error}</p>}

        {!state.pending && !state.error && selected && (
          <article className="card-base space-y-4 p-6">
            <button type="button" onClick={() => setSelected(null)} className="text-sm font-semibold text-cta hover:underline">← Back to articles</button>
            <p className="text-xs font-bold uppercase tracking-wide text-brand-orange">{helpCategoryLabels[selected.category] ?? selected.category}</p>
            <h2 className="text-2xl font-extrabold">{selected.title}</h2>
            <p className="whitespace-pre-wrap break-words text-sm leading-7 text-gray-700 dark:text-gray-200">{selected.body}</p>
          </article>
        )}

        {!state.pending && !state.error && !selected && (
          state.rows.length === 0 ? (
            <div className="card-base space-y-3 p-8 text-center">
              <HelpCircle className="mx-auto h-9 w-9 text-gray-400" aria-hidden="true" />
              <p className="font-semibold">No published help articles match your search yet.</p>
              <p className="text-sm text-gray-600 dark:text-gray-300">Need help with an order or account? Sign in to open a support ticket.</p>
              <Link to="/account/support/new" className="btn-secondary inline-flex">Contact support</Link>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {state.rows.map((article) => (
                <button
                  key={article.id}
                  type="button"
                  onClick={() => setSelected(article)}
                  className="card-base p-5 text-left transition hover:border-brand-orange"
                >
                  <p className="text-xs font-bold uppercase tracking-wide text-brand-orange">{helpCategoryLabels[article.category] ?? article.category}</p>
                  <h2 className="mt-1 text-lg font-extrabold">{article.title}</h2>
                  {article.summary && <p className="mt-1.5 line-clamp-2 text-sm text-gray-600 dark:text-gray-300">{article.summary}</p>}
                </button>
              ))}
            </div>
          )
        )}
      </div>
    </div>
  );
}
