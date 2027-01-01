import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MessageSquare, Star } from "lucide-react";
import { accountCard, AccountPageHeader, EmptyState, ErrorState, LoadingSkeleton } from "@/components/account/AccountLayout";
import { fetchOwnReviews, fetchReviewEligibility, submitVerifiedReview, withdrawOwnReview } from "@/lib/engagement-api";
import { reviewStatusLabels } from "@/lib/engagement-labels";

export default function AccountReviewsPage() {
  const [state, setState] = useState({ pending: true });
  const [draft, setDraft] = useState(null);
  const [rating, setRating] = useState(5);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [notice, setNotice] = useState({});

  const load = useCallback((signal) => {
    Promise.all([fetchReviewEligibility(signal), fetchOwnReviews(signal)]).then(
      ([eligibility, own]) => { if (!signal?.aborted) setState({ eligibility, own }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onSubmit(event) {
    event.preventDefault();
    if (!draft) return;
    setNotice({ busy: true });
    try {
      await submitVerifiedReview({
        orderNumber: draft.orderNumber,
        orderItemId: draft.orderItemId,
        productId: draft.productId,
        rating: Number(rating),
        ...(title.trim() && { title: title.trim() }),
        body: body.trim(),
      });
      setDraft(null);
      setTitle("");
      setBody("");
      setRating(5);
      setNotice({ message: "Review submitted for moderation." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function onWithdraw(id) {
    setNotice({ busy: true });
    try {
      await withdrawOwnReview(id);
      setNotice({ message: "Review withdrawn." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  if (state.pending) return <LoadingSkeleton lines={5} label="Loading reviews…" />;
  if (state.error) return <ErrorState message={state.error} onRetry={() => load()} />;

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title="My Reviews"
        subtitle={`Verified-purchase reviews are available within ${state.eligibility.windowDays} days of delivery.`}
      />

      {notice.error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{notice.error}</p>}
      {notice.message && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">{notice.message}</p>}

      {draft && (
        <form onSubmit={onSubmit} className={`${accountCard} space-y-4`}>
          <h2 className="text-lg font-extrabold">Review {draft.name}</h2>
          <p className="text-xs text-gray-500">Order {draft.orderNumber}</p>
          <label className="block text-sm font-semibold">Rating
            <select value={rating} onChange={(e) => setRating(e.target.value)} className="ml-3 rounded-lg border border-gray-300 bg-transparent px-3 py-1.5 dark:border-gray-700">
              {[5, 4, 3, 2, 1].map((v) => <option key={v} value={v}>{v} / 5</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold">Title (optional)
            <input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700" />
          </label>
          <label className="block text-sm font-semibold">Your feedback
            <textarea required minLength={5} maxLength={2000} rows={4} value={body} onChange={(e) => setBody(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-300 bg-transparent px-3 py-2 text-sm dark:border-gray-700" />
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={Boolean(notice.busy)} className="btn-primary text-sm">Submit review</button>
            <button type="button" onClick={() => setDraft(null)} className="btn-secondary text-sm">Cancel</button>
          </div>
        </form>
      )}

      <section className={`${accountCard} space-y-4`}>
        <h2 className="text-lg font-extrabold">Awaiting feedback ({state.eligibility.items.length})</h2>
        {state.eligibility.items.length === 0 ? (
          <EmptyState icon={Star} title="No delivered items awaiting review" description="Reviews unlock after a meal kit order is delivered." />
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-800">
            {state.eligibility.items.map((item) => (
              <li key={`${item.orderNumber}-${item.orderItemId}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-bold">{item.name}</p>
                  <p className="text-xs text-gray-500">{item.orderNumber} · Delivered {new Date(item.deliveredAt).toLocaleDateString("en-IN")}</p>
                </div>
                <button type="button" onClick={() => setDraft(item)} className="btn-primary px-4 py-2 text-xs">Write review</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={`${accountCard} space-y-4`}>
        <h2 className="text-lg font-extrabold">Submitted reviews ({state.own.length})</h2>
        {state.own.length === 0 ? (
          <EmptyState icon={MessageSquare} title="No reviews submitted yet" description="Your submitted reviews and their moderation status appear here." />
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-800">
            {state.own.map((r) => (
              <li key={r.id} className="space-y-2 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold">
                      {r.product ? <Link to={`/product/${r.product.slug}`} className="hover:underline">{r.product.name}</Link> : "Meal kit"}
                      <span className="ml-2 text-amber-600">{r.rating}/5</span>
                    </p>
                    <p className="text-xs text-gray-500">Status: {reviewStatusLabels[r.status] ?? r.status}</p>
                  </div>
                  {r.status !== "withdrawn" && (
                    <button type="button" onClick={() => onWithdraw(r.id)} className="text-xs font-semibold text-red-700 hover:underline dark:text-red-300">Withdraw</button>
                  )}
                </div>
                {r.title && <p className="text-sm font-semibold">{r.title}</p>}
                <p className="whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-200">{r.body}</p>
                {r.moderationReason && <p className="text-xs text-amber-700 dark:text-amber-300">Moderation note: {r.moderationReason}</p>}
                {r.reply && (
                  <div className="rounded-xl bg-gray-50 p-3 text-xs dark:bg-gray-800/70">
                    <p className="font-bold">FOODBOX response</p>
                    <p className="mt-1">{r.reply.text}</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
