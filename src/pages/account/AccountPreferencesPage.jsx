import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { accountCard, AccountPageHeader, ErrorState, LoadingSkeleton } from "@/components/account/AccountLayout";
import { useAuth } from "@/context/auth-context";
import {
  fetchCommunicationPreferences, fetchPreferences, fetchRecommendations, updateCommunicationPreferences, updatePreferences,
} from "@/lib/account-api";
import { cuisines, dietaryTags, diets, labelOf, priceText } from "@/lib/catalogue";

export default function AccountPreferencesPage() {
  const { user } = useAuth();
  const client = useQueryClient();

  const prefsQuery = useQuery({ queryKey: ["private", user.id, "preferences"], queryFn: ({ signal }) => fetchPreferences(signal) });
  const commsQuery = useQuery({ queryKey: ["private", user.id, "comms"], queryFn: ({ signal }) => fetchCommunicationPreferences(signal) });
  const recsQuery = useQuery({ queryKey: ["private", user.id, "recommendations"], queryFn: ({ signal }) => fetchRecommendations(signal) });

  const [prefDraft, setPrefDraft] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  if (prefsQuery.isPending || commsQuery.isPending) return <LoadingSkeleton lines={5} label="Loading preferences…" />;
  if (prefsQuery.error) return <ErrorState message={prefsQuery.error.message} onRetry={() => prefsQuery.refetch()} />;

  const prefs = prefDraft ?? prefsQuery.data;
  const comms = commsQuery.data;

  const toggle = (field, code) => {
    const base = prefDraft ?? prefsQuery.data;
    const list = base[field] ?? [];
    setPrefDraft({
      ...base,
      [field]: list.includes(code) ? list.filter((item) => item !== code) : [...list, code],
    });
  };

  async function savePrefs() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await updatePreferences({
        version: prefsQuery.data.version,
        dietTypes: prefs.dietTypes,
        cuisines: prefs.cuisines,
        dietaryTags: prefs.dietaryTags,
        preferredServings: prefs.preferredServings ? Number(prefs.preferredServings) : null,
        preferredDeliveryTime: prefs.preferredDeliveryTime || null,
      });
      client.setQueryData(["private", user.id, "preferences"], saved);
      setPrefDraft(null);
      setNotice("Shopping preferences saved. Existing orders and subscriptions are unchanged.");
      void recsQuery.refetch();
    } catch (err) {
      setError(err.message);
      void prefsQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function toggleComm(field, value) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await updateCommunicationPreferences({ version: comms.version, [field]: value });
      client.setQueryData(["private", user.id, "comms"], saved);
      setNotice("Communication preference updated.");
    } catch (err) {
      setError(err.message);
      void commsQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title="Preferences & Recommendations"
        subtitle="Set optional browsing defaults and communication consent. Changing these never alters confirmed orders or subscriptions."
      />

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{notice}</p>}

      <section className={`${accountCard} space-y-5`}>
        <h2 className="text-lg font-extrabold">Meal preferences</h2>

        <fieldset className="space-y-2 text-sm">
          <legend className="font-semibold">Preferred diets</legend>
          <div className="flex flex-wrap gap-2">
            {diets.map(([code, label]) => (
              <label key={code} className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold ${prefs.dietTypes.includes(code) ? "border-brand-orange bg-brand-orange text-gray-950" : "border-gray-300 dark:border-gray-700"}`}>
                <input type="checkbox" className="sr-only" checked={prefs.dietTypes.includes(code)} onChange={() => toggle("dietTypes", code)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-2 text-sm">
          <legend className="font-semibold">Preferred cuisines</legend>
          <div className="flex flex-wrap gap-2">
            {cuisines.map(([code, label]) => (
              <label key={code} className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold ${prefs.cuisines.includes(code) ? "border-brand-orange bg-brand-orange text-gray-950" : "border-gray-300 dark:border-gray-700"}`}>
                <input type="checkbox" className="sr-only" checked={prefs.cuisines.includes(code)} onChange={() => toggle("cuisines", code)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-2 text-sm">
          <legend className="font-semibold">Dietary tags</legend>
          <div className="flex flex-wrap gap-2">
            {dietaryTags.map(([code, label]) => (
              <label key={code} className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-semibold ${prefs.dietaryTags.includes(code) ? "border-brand-orange bg-brand-orange text-gray-950" : "border-gray-300 dark:border-gray-700"}`}>
                <input type="checkbox" className="sr-only" checked={prefs.dietaryTags.includes(code)} onChange={() => toggle("dietaryTags", code)} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <p className="text-xs text-gray-500">Preferences do not imply medical suitability or guarantee allergen-free meals.</p>

        <div className="flex flex-wrap gap-3">
          <button type="button" disabled={busy} onClick={savePrefs} className="btn-primary px-5 py-2 text-sm disabled:opacity-45">
            {busy ? "Saving…" : "Save preferences"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setPrefDraft({ ...prefsQuery.data, dietTypes: [], cuisines: [], dietaryTags: [], preferredServings: null, preferredDeliveryTime: null })}
            className="btn-secondary px-4 py-2 text-sm"
          >
            Clear all
          </button>
        </div>
      </section>

      <section className={`${accountCard} space-y-4`}>
        <h2 className="text-lg font-extrabold">Communication consent</h2>
        <p className="text-xs text-gray-500">Transactional order, security, and verification emails are separate and cannot be turned off here. Marketing opt-ins default to off.</p>
        <div className="space-y-3 text-sm">
          <label className="flex items-start gap-3">
            <input type="checkbox" disabled={busy} checked={Boolean(comms?.promotionalEmail)} onChange={(e) => toggleComm("promotionalEmail", e.target.checked)} className="mt-1 h-4 w-4 accent-brand-orange" />
            <span><strong>Promotional offers</strong><span className="block text-xs text-gray-500">Occasional discounts and seasonal menus by email.</span></span>
          </label>
          <label className="flex items-start gap-3">
            <input type="checkbox" disabled={busy} checked={Boolean(comms?.marketingEmail)} onChange={(e) => toggleComm("marketingEmail", e.target.checked)} className="mt-1 h-4 w-4 accent-brand-orange" />
            <span><strong>Marketing updates</strong><span className="block text-xs text-gray-500">Recipe newsletters and product announcements.</span></span>
          </label>
          <label className="flex items-start gap-3">
            <input type="checkbox" disabled={busy} checked={Boolean(comms?.subscriptionReminders)} onChange={(e) => toggleComm("subscriptionReminders", e.target.checked)} className="mt-1 h-4 w-4 accent-brand-orange" />
            <span><strong>Subscription reminders</strong><span className="block text-xs text-gray-500">Reminders before upcoming selection deadlines (delivered once Phase 15 notifications launch).</span></span>
          </label>
        </div>
      </section>

      <section className={`${accountCard} space-y-4`}>
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          <Sparkles className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Recommended for you
        </h2>
        {!recsQuery.data?.basedOnPreferences ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">Save at least one meal preference above to see rule-based suggestions from our published menu.</p>
        ) : recsQuery.data.items.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-300">No currently available published meals match your saved preferences.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recsQuery.data.items.map((item) => (
              <Link key={item.id} to={`/product/${item.slug}`} className="overflow-hidden rounded-2xl border border-gray-200 transition hover:border-brand-orange dark:border-gray-800">
                {item.image && <img src={item.image} alt="" className="h-32 w-full object-cover" loading="lazy" />}
                <div className="p-3">
                  <p className="font-bold">{item.name}</p>
                  <p className="text-xs text-gray-500">{labelOf(diets, item.dietType)} · {priceText(item.priceMinor)}</p>
                  <p className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-300">{item.reasons.join(" · ")}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
