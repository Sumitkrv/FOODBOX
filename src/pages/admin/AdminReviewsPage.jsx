import { useCallback, useEffect, useState } from "react";
import {
  adminCard, adminInput, AdminPageHeader, adminPrimaryBtn, adminSecondaryBtn, EmptyState, ErrorState,
  LoadingSkeleton, StatusBadge,
} from "@/components/admin/AdminPrimitives";
import { fetchAdminReviewQueue, moderateAdminReview, replyAdminReview } from "@/lib/engagement-api";
import { reviewStatusLabels } from "@/lib/engagement-labels";

export default function AdminReviewsPage() {
  const [status, setStatus] = useState("pending");
  const [rating, setRating] = useState("");
  const [reportedOnly, setReportedOnly] = useState(false);
  const [list, setList] = useState({ pending: true });
  const [replyDrafts, setReplyDrafts] = useState({});
  const [reasonDrafts, setReasonDrafts] = useState({});
  const [notice, setNotice] = useState({});

  const load = useCallback((signal) => {
    fetchAdminReviewQueue({ status, rating, reportedOnly: reportedOnly ? "true" : "" }, signal).then(
      (res) => { if (!signal?.aborted) setList({ rows: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setList({ error: err.message }); },
    );
  }, [status, rating, reportedOnly]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function decide(id, next) {
    setNotice({ busy: id });
    try {
      const reason = reasonDrafts[id]?.trim();
      await moderateAdminReview(id, { status: next, ...(reason && { reason }) });
      setNotice({ message: `Review marked ${next}. Product rating refreshed.` });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  async function sendReply(id) {
    const text = replyDrafts[id]?.trim();
    if (!text) return;
    setNotice({ busy: id });
    try {
      await replyAdminReview(id, text);
      setReplyDrafts((prev) => ({ ...prev, [id]: "" }));
      setNotice({ message: "Official FOODBOX response saved." });
      load();
    } catch (err) {
      setNotice({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Review Moderation"
        subtitle="Apply the same policy to positive and negative feedback. Never rewrite a customer review or secretly alter star ratings."
      />

      <div className={`${adminCard} flex flex-wrap items-center gap-3`}>
        <label className="sr-only" htmlFor="mod-status">Status</label>
        <select id="mod-status" value={status} onChange={(e) => setStatus(e.target.value)} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          {Object.entries(reviewStatusLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <label className="sr-only" htmlFor="mod-rating">Rating</label>
        <select id="mod-rating" value={rating} onChange={(e) => setRating(e.target.value)} className="min-h-10 rounded-lg border border-slate-700 bg-slate-950 px-3 text-sm text-slate-100">
          <option value="">All ratings</option>
          {[5, 4, 3, 2, 1].map((v) => <option key={v} value={v}>{v} stars</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={reportedOnly} onChange={(e) => setReportedOnly(e.target.checked)} />
          Reported only
        </label>
      </div>

      {notice.error && <ErrorState message={notice.error} />}
      {notice.message && <p role="status" className="rounded-xl border border-emerald-900 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice.message}</p>}
      {list.pending && <LoadingSkeleton rows={4} label="Loading review queue…" />}
      {list.error && <ErrorState message={list.error} onRetry={() => load()} />}

      {!list.pending && !list.error && (
        list.rows.length === 0 ? <EmptyState message="No reviews in this queue." /> : (
          <div className="space-y-4">
            {list.rows.map((review) => (
              <article key={review._id} className={`${adminCard} space-y-3`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-semibold text-white">{review.mealKit?.name ?? "Meal kit"} · {review.rating}/5</h2>
                    <p className="text-xs text-slate-400">
                      Reports: {review.reportCount ?? 0} · Helpful: {review.helpfulCount ?? 0}
                    </p>
                  </div>
                  <StatusBadge label={reviewStatusLabels[review.status] ?? review.status} tone={review.status === "published" ? "emerald" : review.reportCount > 0 ? "red" : "slate"} />
                </div>
                {review.title && <p className="text-sm font-medium text-slate-100">{review.title}</p>}
                <p className="whitespace-pre-wrap break-words text-sm text-slate-300">{review.body}</p>
                {review.reply?.text && (
                  <p className="rounded-lg bg-slate-800/70 p-2.5 text-xs text-slate-200">
                    <strong>Official reply:</strong> {review.reply.text}
                  </p>
                )}
                <div className="grid gap-2 pt-2 sm:grid-cols-2">
                  <input
                    type="text"
                    placeholder="Optional moderation reason…"
                    value={reasonDrafts[review._id] ?? ""}
                    onChange={(e) => setReasonDrafts((p) => ({ ...p, [review._id]: e.target.value }))}
                    className={adminInput}
                  />
                  <div className="flex flex-wrap gap-2">
                    {review.status !== "published" && <button type="button" disabled={notice.busy === review._id} onClick={() => decide(review._id, "published")} className={adminPrimaryBtn}>Publish</button>}
                    {review.status !== "rejected" && <button type="button" disabled={notice.busy === review._id} onClick={() => decide(review._id, "rejected")} className={adminSecondaryBtn}>Reject</button>}
                    {review.status !== "hidden" && <button type="button" disabled={notice.busy === review._id} onClick={() => decide(review._id, "hidden")} className={adminSecondaryBtn}>Hide</button>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-3">
                  <input
                    type="text"
                    placeholder="Post official FOODBOX reply…"
                    value={replyDrafts[review._id] ?? ""}
                    onChange={(e) => setReplyDrafts((p) => ({ ...p, [review._id]: e.target.value }))}
                    className={`${adminInput} flex-1`}
                  />
                  <button type="button" disabled={notice.busy === review._id} onClick={() => sendReply(review._id)} className={adminSecondaryBtn}>Save reply</button>
                </div>
              </article>
            ))}
          </div>
        )
      )}
    </div>
  );
}
