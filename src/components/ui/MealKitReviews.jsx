import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Flag, Star, ThumbsUp } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "@/context/auth-context";
import { fetchReviewSummary, reportReview, toggleHelpfulReview } from "@/lib/engagement-api";
import { reviewSortLabels } from "@/lib/engagement-labels";

const dateFmt = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" });

export default function MealKitReviews({ kit }) {
  const { user } = useAuth();
  const [rating, setRating] = useState("");
  const [sort, setSort] = useState("recent");
  const [state, setState] = useState({ pending: true });
  const [notice, setNotice] = useState("");

  const load = useCallback((signal) => {
    fetchReviewSummary(kit.slug, { rating, sort, limit: 10 }, signal).then(
      (res) => { if (!signal?.aborted) setState({ data: res.data, meta: res.meta }); },
      (err) => { if (!signal?.aborted) setState({ error: err.message }); },
    );
  }, [kit.slug, rating, sort]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => load(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [load]);

  async function onHelpful(id) {
    setNotice("");
    try {
      await toggleHelpfulReview(id);
      load();
    } catch (err) {
      setNotice(err.message);
    }
  }

  async function onReport(id) {
    setNotice("");
    try {
      const res = await reportReview(id, { reason: "spam" });
      setNotice(res.duplicate ? "You already reported this review." : "Review reported for moderation.");
    } catch (err) {
      setNotice(err.message);
    }
  }

  const summary = state.data?.summary;

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      className="mx-auto my-12 max-w-5xl rounded-3xl border border-gray-200 bg-white p-6 text-gray-900 shadow-sm sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold">Customer Reviews</h2>
          <p className="mt-2 flex items-center gap-2 text-sm text-gray-700">
            <Star className="h-4 w-4 fill-amber-400 text-amber-500" aria-hidden="true" />
            {summary?.count ? `${summary.average.toFixed(1)} out of 5 · ${summary.count} verified review${summary.count === 1 ? "" : "s"}` : "No published reviews yet"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <label className="sr-only" htmlFor="rev-rating">Filter by rating</label>
          <select id="rev-rating" value={rating} onChange={(e) => setRating(e.target.value)} className="rounded-xl border border-gray-300 px-3 py-2">
            <option value="">All ratings</option>
            {[5, 4, 3, 2, 1].map((v) => <option key={v} value={v}>{v} star{v === 1 ? "" : "s"}</option>)}
          </select>
          <label className="sr-only" htmlFor="rev-sort">Sort reviews</label>
          <select id="rev-sort" value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-xl border border-gray-300 px-3 py-2">
            {Object.entries(reviewSortLabels).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </div>
      </div>

      {summary?.count > 0 && (
        <ul className="mt-4 grid max-w-md gap-1.5 text-xs text-gray-600" aria-label="Rating distribution">
          {[5, 4, 3, 2, 1].map((star) => (
            <li key={star} className="flex items-center gap-2">
              <span className="w-10">{star} star</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
                <div className="h-full rounded-full bg-amber-400" style={{ width: `${summary.percentages[star]}%` }} />
              </div>
              <span className="w-10 text-right tabular-nums">{summary.distribution[star]}</span>
            </li>
          ))}
        </ul>
      )}

      {notice && <p role="status" className="mt-3 text-xs font-semibold text-amber-800">{notice}</p>}
      {state.pending && <p role="status" className="mt-4 text-sm text-gray-500">Loading reviews…</p>}
      {state.error && <p role="alert" className="mt-4 text-sm text-red-700">{state.error}</p>}

      {!state.pending && !state.error && state.data.reviews.length === 0 && (
        <p className="mt-4 text-sm text-gray-500">No verified reviews match this filter yet.</p>
      )}

      {state.data?.reviews.map((review) => (
        <article key={review.id} className="mt-4 border-t border-gray-100 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-amber-700">{review.rating} / 5 · Verified purchase</p>
            <p className="text-xs text-gray-500">{dateFmt.format(new Date(review.publishedAt))}</p>
          </div>
          {review.title && <h3 className="mt-1.5 font-bold">{review.title}</h3>}
          <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-gray-700">{review.body}</p>
          {review.reply && (
            <div className="mt-3 rounded-xl bg-gray-50 p-3 text-xs text-gray-700">
              <p className="font-bold text-gray-900">FOODBOX response</p>
              <p className="mt-1">{review.reply.text}</p>
            </div>
          )}
          {user && (
            <div className="mt-3 flex flex-wrap gap-4 text-xs text-gray-600">
              <button type="button" onClick={() => onHelpful(review.id)} className="inline-flex items-center gap-1 font-semibold hover:text-gray-900">
                <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" /> Helpful ({review.helpfulCount})
              </button>
              <button type="button" onClick={() => onReport(review.id)} className="inline-flex items-center gap-1 hover:text-red-700">
                <Flag className="h-3.5 w-3.5" aria-hidden="true" /> Report
              </button>
            </div>
          )}
        </article>
      ))}

      <div className="mt-5 border-t border-gray-100 pt-4 text-sm">
        {user ? (
          <Link to="/account/reviews" className="font-semibold text-cta hover:underline">Manage or write a verified review in My Account →</Link>
        ) : (
          <Link to="/login" className="font-semibold text-cta hover:underline">Sign in to review a delivered meal kit</Link>
        )}
      </div>
    </motion.section>
  );
}
