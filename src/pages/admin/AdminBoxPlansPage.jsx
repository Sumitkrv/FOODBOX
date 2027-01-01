import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Plus } from "lucide-react";
import { diets, priceText } from "@/lib/catalogue";
import {
  adminArchiveBoxPlan, adminCreateBoxPlan, adminGetBoxPlan, adminListBoxPlans, adminPublishBoxPlan, adminUpdateBoxPlan,
} from "@/lib/subscription-api";
import { frequencies, planStatuses, pricingStrategies, subscriptionLabel, subscriptionTone } from "@/lib/subscription-labels";

const card = "rounded-2xl border border-slate-800 bg-slate-900 p-5";
const inputClass = "w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100";
const btn = "min-h-10 rounded-xl px-4 text-sm font-semibold transition disabled:opacity-45";

function blankPlan() {
  return {
    code: "",
    name: "",
    description: "",
    minMeals: "2",
    maxMeals: "4",
    servingsText: "2,4",
    diets: [],
    maxPerRecipe: "2",
    allowAddOns: true,
    freeDelivery: false,
    couponsAllowed: true,
    strategy: "PER_MEAL",
    perMealRupees: "249",
    baseRupees: "0",
    perServingRupees: "129",
    fixedRows: [],
    subscriptionEligible: true,
    frequencies: ["WEEKLY", "FORTNIGHTLY"],
    subscriptionDiscountPct: "0",
    autoRenewEligible: false,
    sortOrder: "0",
  };
}

function toDraft(plan) {
  return {
    code: plan.code,
    name: plan.name,
    description: plan.description ?? "",
    minMeals: String(plan.minMeals),
    maxMeals: String(plan.maxMeals),
    servingsText: (plan.servings ?? [2]).join(","),
    diets: plan.diets ?? [],
    maxPerRecipe: String(plan.maxPerRecipe ?? 2),
    allowAddOns: Boolean(plan.allowAddOns),
    freeDelivery: Boolean(plan.freeDelivery),
    couponsAllowed: Boolean(plan.couponsAllowed),
    strategy: plan.pricing?.strategy ?? "PER_MEAL",
    perMealRupees: String((plan.pricing?.perMeal?.[0]?.priceMinor ?? 0) / 100),
    baseRupees: String((plan.pricing?.baseMinor ?? 0) / 100),
    perServingRupees: String((plan.pricing?.perServingMinor ?? 0) / 100),
    fixedRows: (plan.pricing?.fixed ?? []).map((row) => ({ meals: row.meals, servings: row.servings, rupees: String(row.priceMinor / 100) })),
    subscriptionEligible: Boolean(plan.subscriptionEligible),
    frequencies: plan.frequencies ?? [],
    subscriptionDiscountPct: String((plan.subscriptionDiscountBps ?? 0) / 100),
    autoRenewEligible: Boolean(plan.autoRenewEligible),
    sortOrder: String(plan.sortOrder ?? 0),
  };
}

export default function AdminBoxPlansPage() {
  const client = useQueryClient();
  const [selectedId, setSelectedId] = useState(null);
  const [version, setVersion] = useState(0);
  const [draft, setDraft] = useState(blankPlan);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const listQuery = useQuery({
    queryKey: ["admin", "box-plans"],
    queryFn: ({ signal }) => adminListBoxPlans({ page: 1, limit: 50 }, signal),
  });
  const plans = listQuery.data?.data ?? [];

  async function openPlan(id) {
    setError("");
    setMessage("");
    const plan = await adminGetBoxPlan(id);
    setSelectedId(plan.id);
    setVersion(plan.version);
    setDraft(toDraft(plan));
  }

  function startNew() {
    setSelectedId("new");
    setVersion(0);
    setDraft(blankPlan());
    setError("");
    setMessage("");
  }

  function buildPayload() {
    const servings = [...new Set(draft.servingsText.split(",").map((s) => Number.parseInt(s.trim(), 10)).filter((n) => n >= 1 && n <= 20))];
    const minMeals = Number.parseInt(draft.minMeals, 10);
    const maxMeals = Number.parseInt(draft.maxMeals, 10);
    const pricing = draft.strategy === "FIXED"
      ? {
        strategy: "FIXED",
        fixed: draft.fixedRows.map((row) => ({
          meals: Number(row.meals),
          servings: Number(row.servings),
          priceMinor: Math.max(0, Math.round((Number(row.rupees) || 0) * 100)),
        })),
      }
      : draft.strategy === "PER_MEAL"
        ? {
          strategy: "PER_MEAL",
          perMeal: servings.map((s) => ({ servings: s, priceMinor: Math.max(0, Math.round((Number(draft.perMealRupees) || 0) * 100)) })),
        }
        : {
          strategy: "PER_SERVING",
          baseMinor: Math.max(0, Math.round((Number(draft.baseRupees) || 0) * 100)),
          perServingMinor: Math.max(0, Math.round((Number(draft.perServingRupees) || 0) * 100)),
        };

    return {
      ...(selectedId === "new" && { code: draft.code.trim().toLowerCase() }),
      name: draft.name.trim(),
      description: draft.description.trim(),
      minMeals,
      maxMeals,
      servings,
      diets: draft.diets,
      maxPerRecipe: Number.parseInt(draft.maxPerRecipe, 10) || 1,
      allowAddOns: draft.allowAddOns,
      freeDelivery: draft.freeDelivery,
      couponsAllowed: draft.couponsAllowed,
      pricing,
      subscriptionEligible: draft.subscriptionEligible,
      frequencies: draft.frequencies,
      subscriptionDiscountBps: Math.max(0, Math.min(9000, Math.round((Number(draft.subscriptionDiscountPct) || 0) * 100))),
      autoRenewEligible: draft.autoRenewEligible,
      sortOrder: Number.parseInt(draft.sortOrder, 10) || 0,
    };
  }

  async function handleSave(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = buildPayload();
      const saved = selectedId === "new"
        ? await adminCreateBoxPlan(payload)
        : await adminUpdateBoxPlan(selectedId, { version, ...payload });
      setSelectedId(saved.id);
      setVersion(saved.version);
      setDraft(toDraft(saved));
      setMessage(selectedId === "new" ? "Box plan draft created." : "Box plan draft saved.");
      await client.invalidateQueries({ queryKey: ["admin", "box-plans"] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePublish() {
    if (!selectedId || selectedId === "new") return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const saved = await adminPublishBoxPlan(selectedId, { version });
      setVersion(saved.version);
      setMessage(`Published v${saved.publishedVersion}. Existing subscriptions keep their accepted version.`);
      await client.invalidateQueries({ queryKey: ["admin", "box-plans"] });
    } catch (err) {
      const detail = err.details?.map((d) => d.message).join(" ");
      setError(detail ? `${err.message} ${detail}` : err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive() {
    if (!selectedId || selectedId === "new") return;
    setBusy(true);
    setError("");
    try {
      const saved = await adminArchiveBoxPlan(selectedId, version);
      setVersion(saved.version);
      setMessage("Box plan archived.");
      await client.invalidateQueries({ queryKey: ["admin", "box-plans"] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function populateFixedMatrix() {
    const servings = draft.servingsText.split(",").map((s) => Number.parseInt(s.trim(), 10)).filter((n) => n >= 1 && n <= 20);
    const minM = Number.parseInt(draft.minMeals, 10) || 1;
    const maxM = Number.parseInt(draft.maxMeals, 10) || minM;
    const rows = [];
    for (const s of servings) {
      for (let m = minM; m <= maxM; m += 1) {
        const existing = draft.fixedRows.find((r) => Number(r.meals) === m && Number(r.servings) === s);
        rows.push(existing ?? { meals: m, servings: s, rupees: "0" });
      }
    }
    setDraft((prev) => ({ ...prev, fixedRows: rows }));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold">
            <Box className="h-6 w-6 text-brand-orange" aria-hidden="true" />
            Box Plans
          </h1>
          <p className="mt-1 text-sm text-slate-400">Configure meal counts, serving constraints, pricing strategies, and versioned subscription rules.</p>
        </div>
        <button type="button" onClick={startNew} className={`${btn} inline-flex items-center gap-2 bg-brand-orange text-slate-950`}>
          <Plus className="h-4 w-4" aria-hidden="true" /> New box plan
        </button>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[1fr_1.5fr]">
        <section className={`${card} space-y-3`}>
          <h2 className="text-sm font-bold uppercase tracking-wide text-slate-400">Plans</h2>
          {listQuery.isPending && <p role="status" className="text-sm text-slate-400">Loading plans…</p>}
          {listQuery.error && <p role="alert" className="text-sm text-red-400">{listQuery.error.message}</p>}
          {!listQuery.isPending && plans.length === 0 && <p className="text-sm text-slate-400">No box plans created yet.</p>}
          <ul className="space-y-2">
            {plans.map((plan) => (
              <li key={plan.id}>
                <button
                  type="button"
                  onClick={() => openPlan(plan.id)}
                  className={`w-full rounded-xl border p-3 text-left ${selectedId === plan.id ? "border-brand-orange bg-slate-800" : "border-slate-800 hover:border-slate-600"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-bold text-white">{plan.name}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${subscriptionTone(plan.status)}`}>
                      {subscriptionLabel(planStatuses, plan.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {plan.minMeals}–{plan.maxMeals} meals · Serves {plan.servings.join(", ")} · {subscriptionLabel(pricingStrategies, plan.pricing.strategy)} · v{plan.publishedVersion}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className={card}>
          {!selectedId ? (
            <p className="text-sm text-slate-400">Select a box plan to edit or click "New box plan".</p>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              <h2 className="text-lg font-bold">{selectedId === "new" ? "Create box plan" : `Edit: ${draft.name}`}</h2>
              {error && <p role="alert" className="rounded-xl bg-red-950/60 p-3 text-sm text-red-200">{error}</p>}
              {message && <p role="status" className="rounded-xl bg-emerald-950/60 p-3 text-sm text-emerald-200">{message}</p>}

              <div className="grid gap-3 sm:grid-cols-2">
                {selectedId === "new" && (
                  <label className="text-sm">
                    <span className="mb-1 block text-slate-300">Code (lowercase slug)</span>
                    <input required pattern="[a-z0-9-]+" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} placeholder="couple-box" className={inputClass} />
                  </label>
                )}
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Name</span>
                  <input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inputClass} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Min meals</span>
                  <input required type="number" min="1" max="21" value={draft.minMeals} onChange={(e) => setDraft({ ...draft, minMeals: e.target.value })} className={inputClass} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Max meals</span>
                  <input required type="number" min="1" max="21" value={draft.maxMeals} onChange={(e) => setDraft({ ...draft, maxMeals: e.target.value })} className={inputClass} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Allowed servings (comma-separated)</span>
                  <input required value={draft.servingsText} onChange={(e) => setDraft({ ...draft, servingsText: e.target.value })} className={inputClass} />
                </label>
                <label className="text-sm">
                  <span className="mb-1 block text-slate-300">Max duplicate per recipe</span>
                  <input required type="number" min="1" max="21" value={draft.maxPerRecipe} onChange={(e) => setDraft({ ...draft, maxPerRecipe: e.target.value })} className={inputClass} />
                </label>
              </div>

              <label className="block text-sm">
                <span className="mb-1 block text-slate-300">Description</span>
                <textarea rows={2} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className={inputClass} />
              </label>

              <fieldset className="space-y-2 text-sm">
                <legend className="text-slate-300">Eligible diets (leave empty to allow all)</legend>
                <div className="flex flex-wrap gap-2">
                  {diets.map(([code, label]) => (
                    <label key={code} className="rounded-lg border border-slate-700 px-3 py-1 text-xs">
                      <input
                        type="checkbox"
                        className="mr-1.5 accent-brand-orange"
                        checked={draft.diets.includes(code)}
                        onChange={(e) => setDraft((prev) => ({
                          ...prev,
                          diets: e.target.checked ? [...prev.diets, code] : prev.diets.filter((d) => d !== code),
                        }))}
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="space-y-3 border-t border-slate-800 pt-4">
                <label className="block text-sm">
                  <span className="mb-1 block text-slate-300">Pricing strategy</span>
                  <select value={draft.strategy} onChange={(e) => setDraft({ ...draft, strategy: e.target.value })} className={inputClass}>
                    {pricingStrategies.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                  </select>
                </label>

                {draft.strategy === "PER_MEAL" && (
                  <label className="block text-sm">
                    <span className="mb-1 block text-slate-300">Price per meal (₹) — applied to each listed serving size</span>
                    <input type="number" min="0" step="0.01" value={draft.perMealRupees} onChange={(e) => setDraft({ ...draft, perMealRupees: e.target.value })} className={inputClass} />
                    <span className="mt-1 block text-[11px] text-slate-500">Stored as {priceText(Math.round((Number(draft.perMealRupees) || 0) * 100))}</span>
                  </label>
                )}

                {draft.strategy === "PER_SERVING" && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-sm">
                      <span className="mb-1 block text-slate-300">Base fee (₹)</span>
                      <input type="number" min="0" step="0.01" value={draft.baseRupees} onChange={(e) => setDraft({ ...draft, baseRupees: e.target.value })} className={inputClass} />
                    </label>
                    <label className="text-sm">
                      <span className="mb-1 block text-slate-300">Price per serving (₹)</span>
                      <input type="number" min="0" step="0.01" value={draft.perServingRupees} onChange={(e) => setDraft({ ...draft, perServingRupees: e.target.value })} className={inputClass} />
                    </label>
                  </div>
                )}

                {draft.strategy === "FIXED" && (
                  <div className="space-y-2">
                    <button type="button" onClick={populateFixedMatrix} className={`${btn} bg-slate-800 text-xs text-white`}>Generate meal × serving grid</button>
                    {draft.fixedRows.map((row, i) => (
                      <div key={`${row.meals}-${row.servings}`} className="flex items-center gap-2 text-xs">
                        <span className="w-36">{row.meals} meals · {row.servings} servings</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.rupees}
                          onChange={(e) => setDraft((prev) => ({
                            ...prev,
                            fixedRows: prev.fixedRows.map((r, idx) => idx === i ? { ...r, rupees: e.target.value } : r),
                          }))}
                          className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1"
                        />
                        <span className="text-slate-500">₹</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-4 border-t border-slate-800 pt-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" checked={draft.allowAddOns} onChange={(e) => setDraft({ ...draft, allowAddOns: e.target.checked })} /> Allow add-ons</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={draft.freeDelivery} onChange={(e) => setDraft({ ...draft, freeDelivery: e.target.checked })} /> Free delivery</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={draft.couponsAllowed} onChange={(e) => setDraft({ ...draft, couponsAllowed: e.target.checked })} /> Coupons allowed</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={draft.subscriptionEligible} onChange={(e) => setDraft({ ...draft, subscriptionEligible: e.target.checked })} /> Subscribable</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={draft.autoRenewEligible} onChange={(e) => setDraft({ ...draft, autoRenewEligible: e.target.checked })} /> Auto-renewal eligible</label>
              </div>

              {draft.subscriptionEligible && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <fieldset className="space-y-1 text-sm">
                    <legend className="text-slate-300">Frequencies</legend>
                    <div className="flex flex-wrap gap-2">
                      {frequencies.map(([code, label]) => (
                        <label key={code} className="rounded-lg border border-slate-700 px-3 py-1 text-xs">
                          <input
                            type="checkbox"
                            className="mr-1.5 accent-brand-orange"
                            checked={draft.frequencies.includes(code)}
                            onChange={(e) => setDraft((prev) => ({
                              ...prev,
                              frequencies: e.target.checked ? [...prev.frequencies, code] : prev.frequencies.filter((f) => f !== code),
                            }))}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <label className="text-sm">
                    <span className="mb-1 block text-slate-300">Subscription discount (%)</span>
                    <input type="number" min="0" max="90" step="0.01" value={draft.subscriptionDiscountPct} onChange={(e) => setDraft({ ...draft, subscriptionDiscountPct: e.target.value })} className={inputClass} />
                  </label>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
                <button type="submit" disabled={busy} className={`${btn} bg-brand-orange text-slate-950`}>{busy ? "Saving…" : "Save draft"}</button>
                {selectedId !== "new" && (
                  <div className="flex gap-2">
                    <button type="button" disabled={busy} onClick={handlePublish} className={`${btn} bg-emerald-500 text-slate-950`}>Publish version</button>
                    <button type="button" disabled={busy} onClick={handleArchive} className={`${btn} border border-red-700 text-red-300`}>Archive</button>
                  </div>
                )}
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
