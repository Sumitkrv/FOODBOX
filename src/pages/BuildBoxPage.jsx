import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Check, Info, Minus, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import PageHero from "@/components/ui/PageHero";
import { useAuth } from "@/context/auth-context";
import { useCart } from "@/context/CartContext";
import { privateGet } from "@/lib/auth-client";
import { allergens as allergenLabels, diets, labelOf, priceText } from "@/lib/catalogue";
import { loadBoxDraft, saveBoxDraft, clearBoxDraft } from "@/lib/box-draft";
import { addressLine, addressName, closingText, dayText, windowText } from "@/lib/delivery-labels";
import { useDeliveryPin } from "@/lib/delivery-pin";
import { openSubscriptionCheckout } from "@/lib/razorpay";
import {
  enrollSubscription, fetchBoxPlans, fetchMenuWeek, fetchMenuWeeks, fetchSubscriptionOptions, fetchSubscriptionQuote, quoteBoxSelection,
  verifySubscriptionAuthorization,
} from "@/lib/subscription-api";
import { billingModes, frequencies, mealCountTotal, pricingStrategies, subscriptionLabel } from "@/lib/subscription-labels";
import { api } from "@/lib/api-client";

const panel = "rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-6";
const stepNames = [
  "Plan & Week",
  "Size & Meals",
  "Pick Recipes",
  "Customize",
  "Review & Checkout",
];

function mealSummary(meals, catalogById) {
  return meals.map((entry) => ({
    ...entry,
    meta: catalogById.get(entry.productId),
  }));
}

export default function BuildBoxPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const cart = useCart();
  const savedPin = useDeliveryPin();

  const initialDraft = useMemo(() => loadBoxDraft(), []);
  const [step, setStep] = useState(1);
  const [planId, setPlanId] = useState(params.get("plan") || initialDraft?.planId || "");
  const [menuId, setMenuId] = useState(params.get("menu") || initialDraft?.menuId || "");
  const [servings, setServings] = useState(initialDraft?.servings ?? null);
  const [targetMeals, setTargetMeals] = useState(initialDraft?.targetMeals ?? null);
  const [meals, setMeals] = useState(initialDraft?.meals ?? []);
  const [purchase, setPurchase] = useState(initialDraft?.purchase ?? "once");
  const [frequency, setFrequency] = useState(initialDraft?.frequency ?? "WEEKLY");
  const [billingMode, setBillingMode] = useState(initialDraft?.billingMode ?? "MANUAL_RENEWAL");
  const [addressId, setAddressId] = useState("");
  const [deliveryDate, setDeliveryDate] = useState("");
  const [slotId, setSlotId] = useState("");
  const [useDefaults, setUseDefaults] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [infoMeal, setInfoMeal] = useState(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const plansQuery = useQuery({ queryKey: ["public", "box-plans"], queryFn: ({ signal }) => fetchBoxPlans(signal), staleTime: 30_000 });
  const optionsQuery = useQuery({ queryKey: ["public", "subscription-options"], queryFn: ({ signal }) => fetchSubscriptionOptions(signal), staleTime: 30_000 });
  const weeksQuery = useQuery({
    queryKey: ["public", "menu-weeks", savedPin || "all"],
    queryFn: ({ signal }) => fetchMenuWeeks(savedPin || undefined, signal),
    staleTime: 30_000,
  });

  const plans = plansQuery.data ?? [];
  const openWeeks = (weeksQuery.data ?? []).filter((w) => w.status === "PUBLISHED");
  const plan = plans.find((item) => item.id === planId) ?? plans[0];
  const week = openWeeks.find((item) => item.id === menuId) ?? openWeeks[0];
  const effectivePlanId = plan?.id ?? "";
  const effectiveMenuId = week?.id ?? "";
  const effectiveServings = servings && plan?.servings?.includes(servings) ? servings : plan?.servings?.[0] ?? 2;
  const effectiveTarget = targetMeals && plan && targetMeals >= plan.minMeals && targetMeals <= plan.maxMeals ? targetMeals : plan?.minMeals ?? 3;

  const menuDetailQuery = useQuery({
    queryKey: ["public", "menu-week", effectiveMenuId],
    queryFn: ({ signal }) => fetchMenuWeek(effectiveMenuId, signal),
    enabled: Boolean(effectiveMenuId),
    staleTime: 30_000,
  });

  const addressesQuery = useQuery({
    queryKey: ["private", user?.id, "addresses"],
    queryFn: ({ signal }) => privateGet("/users/me/addresses", { signal }),
    enabled: Boolean(user && user.role === "CUSTOMER"),
  });
  const addresses = addressesQuery.data ?? [];
  const selectedAddress = addresses.find((a) => a.id === addressId) ?? addresses.find((a) => a.isDefault) ?? addresses[0];

  const datesQuery = useQuery({
    queryKey: ["public", "delivery-dates", selectedAddress?.postalCode],
    queryFn: ({ signal }) => api(`/delivery/slots?pincode=${encodeURIComponent(selectedAddress.postalCode)}`, { signal }),
    enabled: Boolean(selectedAddress?.postalCode && purchase === "subscription"),
  });
  const bookableDates = (datesQuery.data?.dates ?? []).filter((d) => d.state === "AVAILABLE" && (!week || (d.date >= week.startDate && d.date <= week.endDate)));
  const activeDate = deliveryDate && bookableDates.some((d) => d.date === deliveryDate) ? deliveryDate : bookableDates[0]?.date ?? "";

  const slotsQuery = useQuery({
    queryKey: ["public", "delivery-slots", selectedAddress?.postalCode, activeDate],
    queryFn: ({ signal }) => api(`/delivery/slots?pincode=${encodeURIComponent(selectedAddress.postalCode)}&date=${encodeURIComponent(activeDate)}`, { signal }),
    enabled: Boolean(selectedAddress?.postalCode && activeDate && purchase === "subscription"),
  });
  const openSlots = (slotsQuery.data?.slots ?? []).filter((s) => s.state === "AVAILABLE");
  const activeSlotId = slotId && openSlots.some((s) => s.id === slotId) ? slotId : openSlots[0]?.id ?? "";

  // Persist unfinished choices safely in localStorage (no personal data, tokens, or prices).
  useEffect(() => {
    saveBoxDraft({
      planId: effectivePlanId, menuId: effectiveMenuId, servings: effectiveServings,
      targetMeals: effectiveTarget, meals, purchase, frequency, billingMode,
    });
  }, [effectivePlanId, effectiveMenuId, effectiveServings, effectiveTarget, meals, purchase, frequency, billingMode]);

  const catalogItems = useMemo(() => menuDetailQuery.data?.items ?? [], [menuDetailQuery.data]);
  const catalogById = useMemo(() => new Map(catalogItems.map((item) => [item.productId, item])), [catalogItems]);
  const eligibleMeals = useMemo(() => {
    if (!plan) return catalogItems;
    return catalogItems.filter((item) => {
      if (plan.diets?.length && !plan.diets.includes(item.dietType)) return false;
      if (!item.variants?.some((v) => v.servings === effectiveServings)) return false;
      return true;
    });
  }, [catalogItems, plan, effectiveServings]);

  const totalSelected = mealCountTotal(meals);
  const remaining = Math.max(0, effectiveTarget - totalSelected);
  const options = optionsQuery.data;
  const availableModes = useMemo(() => {
    if (!options?.enabled || !plan?.subscriptionEligible) return [];
    return (options.billingModes ?? []).filter((mode) => mode !== "AUTO_RENEWAL" || plan.autoRenewEligible);
  }, [options, plan]);
  const effectiveBillingMode = availableModes.includes(billingMode) ? billingMode : availableModes[0] ?? "MANUAL_RENEWAL";
  const effectiveFrequency = plan?.frequencies?.includes(frequency) ? frequency : plan?.frequencies?.[0] ?? "WEEKLY";

  // Server-derived box quote (never computed client-side as authoritative).
  const boxQuoteBody = effectivePlanId && effectiveMenuId && meals.length
    ? {
      planId: effectivePlanId, menuId: effectiveMenuId, servings: effectiveServings, meals,
      purchase, ...(savedPin && { pincode: savedPin }),
    }
    : null;

  const boxQuoteQuery = useQuery({
    queryKey: ["box-quote", JSON.stringify(boxQuoteBody)],
    queryFn: ({ signal }) => quoteBoxSelection(boxQuoteBody, signal),
    enabled: Boolean(boxQuoteBody && totalSelected > 0),
    retry: false,
  });

  const subQuoteBody = purchase === "subscription" && user && user.role === "CUSTOMER" && selectedAddress && activeSlotId && boxQuoteQuery.data?.valid
    ? {
      planId: effectivePlanId, menuId: effectiveMenuId, servings: effectiveServings, meals,
      frequency: effectiveFrequency, billingMode: effectiveBillingMode, addressId: selectedAddress.id, slotId: activeSlotId,
    }
    : null;

  const subQuoteQuery = useQuery({
    queryKey: ["private", user?.id, "sub-quote", JSON.stringify(subQuoteBody)],
    queryFn: ({ signal }) => fetchSubscriptionQuote(subQuoteBody, signal),
    enabled: Boolean(subQuoteBody),
    retry: false,
  });

  function updateMealQty(productId, delta) {
    setActionError("");
    setAcceptedTerms(false);
    setMeals((prev) => {
      const existing = prev.find((m) => m.productId === productId);
      const current = existing?.quantity ?? 0;
      const next = current + delta;
      if (next <= 0) return prev.filter((m) => m.productId !== productId);
      if (delta > 0 && totalSelected >= effectiveTarget) return prev;
      const entry = catalogById.get(productId);
      const cap = Math.min(plan?.maxPerRecipe ?? 21, entry?.maxPerBox || Infinity);
      if (next > cap) return prev;
      if (existing) return prev.map((m) => m.productId === productId ? { ...m, quantity: next } : m);
      return [...prev, { productId, quantity: next, addOns: [] }];
    });
  }

  function updateAddOn(productId, addOnId, delta) {
    setAcceptedTerms(false);
    setMeals((prev) => prev.map((meal) => {
      if (meal.productId !== productId) return meal;
      const existing = meal.addOns.find((a) => a.addOnId === addOnId);
      const next = (existing?.quantity ?? 0) + delta;
      const rest = meal.addOns.filter((a) => a.addOnId !== addOnId);
      return { ...meal, addOns: next > 0 ? [...rest, { addOnId, quantity: Math.min(next, 20) }] : rest };
    }));
  }

  async function handleAddToCart() {
    setActionError("");
    if (!user) {
      navigate("/login", { state: { next: "/build-your-box", notice: "Sign in to add your meal box to your cart. Your selections are saved." } });
      return;
    }
    setBusy(true);
    try {
      await cart.addBox({ planId: effectivePlanId, menuId: effectiveMenuId, servings: effectiveServings, meals });
      clearBoxDraft();
      setMeals([]);
      navigate("/cart");
    } catch (error) {
      setActionError(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSubscribe() {
    setActionError("");
    const quote = subQuoteQuery.data;
    if (!quote?.valid || !acceptedTerms) return;
    setBusy(true);
    try {
      const created = await enrollSubscription({
        planId: effectivePlanId, menuId: effectiveMenuId, servings: effectiveServings, meals,
        frequency: effectiveFrequency, billingMode: effectiveBillingMode, addressId: selectedAddress.id, slotId: activeSlotId,
        useDefaults, revision: quote.revision, policyVersion: quote.policyVersion, accept: true,
      });
      clearBoxDraft();
      if (created.authorization) {
        const outcome = await openSubscriptionCheckout(created.authorization);
        if (outcome.outcome === "authorized") {
          await verifySubscriptionAuthorization(created.id, {
            razorpayPaymentId: outcome.response.razorpay_payment_id,
            razorpaySubscriptionId: outcome.response.razorpay_subscription_id,
            razorpaySignature: outcome.response.razorpay_signature,
          });
        }
      }
      navigate(`/account/subscriptions?id=${encodeURIComponent(created.id)}`);
    } catch (error) {
      setActionError(error.message);
      if (error.code === "QUOTE_CHANGED") void subQuoteQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  const loading = plansQuery.isPending || weeksQuery.isPending;
  const quote = boxQuoteQuery.data;
  const selectedDetails = mealSummary(meals, catalogById);

  return (
    <div className="min-h-screen bg-brand-cream pb-24 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <PageHero
        title="Build Your Own Box"
        subtitle="Pick a plan, choose your meals from this week's published menu, and order once or subscribe."
        breadcrumbs={[{ label: "Build Your Box" }]}
      />

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 lg:px-8">
        {/* Stepper */}
        <ol className="flex gap-2 overflow-x-auto pb-2" aria-label="Box builder steps">
          {stepNames.map((label, index) => {
            const number = index + 1;
            const active = step === number;
            const done = step > number;
            return (
              <li key={label} className="shrink-0">
                <button
                  type="button"
                  onClick={() => setStep(number)}
                  aria-current={active ? "step" : undefined}
                  className={`flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition ${active
                    ? "border-brand-orange bg-brand-orange text-gray-950"
                    : done
                      ? "border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200"
                      : "border-gray-200 bg-white text-gray-600 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300"}`}
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-black/10 text-xs font-bold">{done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : number}</span>
                  {label}
                </button>
              </li>
            );
          })}
        </ol>

        {loading && <p role="status" className="text-sm font-medium">Loading box plans and weekly menus…</p>}
        {(plansQuery.error || weeksQuery.error) && (
          <div role="alert" className={`${panel} flex items-start gap-3 text-red-700 dark:text-red-300`}>
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <p className="text-sm">{plansQuery.error?.message || weeksQuery.error?.message}</p>
          </div>
        )}
        {!loading && (!plans.length || !openWeeks.length) && (
          <div className={`${panel} space-y-3 text-center`}>
            <h2 className="text-xl font-extrabold">Box builder isn't open right now</h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {!plans.length ? "No published box plans are available yet." : "No open weekly menu is accepting meal selections right now."}
            </p>
            <div className="flex justify-center gap-3">
              <Link to="/weekly-menu" className="btn-secondary px-5 py-2 text-sm">Weekly Menu</Link>
              <Link to="/meal-kits" className="btn-primary px-5 py-2 text-sm">Browse Meal Kits</Link>
            </div>
          </div>
        )}

        {!loading && plans.length > 0 && openWeeks.length > 0 && (
          <div className="grid items-start gap-6 lg:grid-cols-[1.7fr_1fr]">
            <main className="space-y-6">
              {/* STEP 1: Plan & Week */}
              {step === 1 && (
                <section className={`${panel} space-y-6`}>
                  <div>
                    <h2 className="text-xl font-extrabold">1. Choose a box plan</h2>
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      {plans.map((item) => {
                        const selected = item.id === effectivePlanId;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => { setPlanId(item.id); setMeals([]); setAcceptedTerms(false); }}
                            className={`rounded-2xl border p-4 text-left transition ${selected
                              ? "border-brand-orange bg-brand-orange/10 ring-1 ring-brand-orange"
                              : "border-gray-200 hover:border-brand-orange/50 dark:border-gray-800"}`}
                          >
                            {item.image && <img src={item.image} alt="" className="mb-3 h-32 w-full rounded-xl object-cover" />}
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-extrabold">{item.name}</p>
                              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-bold dark:bg-gray-800">v{item.version}</span>
                            </div>
                            {item.description && <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">{item.description}</p>}
                            <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                              {item.minMeals === item.maxMeals ? `${item.minMeals} meals` : `${item.minMeals}–${item.maxMeals} meals`} · Serves {item.servings.join(", ")} · {subscriptionLabel(pricingStrategies, item.pricing.strategy)}
                            </p>
                            {item.subscriptionEligible && item.subscriptionDiscountBps > 0 && (
                              <p className="mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                                {(item.subscriptionDiscountBps / 100).toFixed(item.subscriptionDiscountBps % 100 ? 2 : 0)}% off on subscriptions
                              </p>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <h3 className="text-base font-extrabold">Choose delivery week</h3>
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      {openWeeks.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={item.id === effectiveMenuId}
                          onClick={() => { setMenuId(item.id); setMeals([]); setAcceptedTerms(false); }}
                          className={`rounded-2xl border p-3 text-left transition ${item.id === effectiveMenuId
                            ? "border-brand-orange bg-brand-orange/10"
                            : "border-gray-200 hover:border-brand-orange/50 dark:border-gray-800"}`}
                        >
                          <p className="font-bold">{item.title}</p>
                          <p className="text-xs text-gray-600 dark:text-gray-300">{dayText(item.startDate)} – {dayText(item.endDate)}</p>
                          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">Deadline: {closingText(item.selectionDeadline)} IST</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button type="button" onClick={() => setStep(2)} className="btn-primary px-6 py-3 text-sm">Next: Size & meals</button>
                  </div>
                </section>
              )}

              {/* STEP 2: Servings & Meal Count */}
              {step === 2 && plan && (
                <section className={`${panel} space-y-6`}>
                  <h2 className="text-xl font-extrabold">2. Serving size & meal count</h2>
                  <div>
                    <p className="mb-2 text-sm font-bold">People per meal</p>
                    <div className="flex flex-wrap gap-3">
                      {plan.servings.map((size) => (
                        <button
                          key={size}
                          type="button"
                          aria-pressed={effectiveServings === size}
                          onClick={() => { setServings(size); setMeals([]); setAcceptedTerms(false); }}
                          className={`min-h-12 rounded-2xl border px-5 font-bold ${effectiveServings === size ? "border-brand-orange bg-brand-orange text-gray-950" : "border-gray-200 dark:border-gray-700"}`}
                        >
                          {size} {size === 1 ? "person" : "people"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="mb-2 text-sm font-bold">Number of meals in this box</p>
                    <div className="flex flex-wrap gap-3">
                      {Array.from({ length: plan.maxMeals - plan.minMeals + 1 }, (_, i) => plan.minMeals + i).map((count) => (
                        <button
                          key={count}
                          type="button"
                          aria-pressed={effectiveTarget === count}
                          onClick={() => {
                            setTargetMeals(count);
                            if (totalSelected > count) setMeals([]);
                            setAcceptedTerms(false);
                          }}
                          className={`min-h-12 rounded-2xl border px-5 font-bold ${effectiveTarget === count ? "border-brand-orange bg-brand-orange text-gray-950" : "border-gray-200 dark:border-gray-700"}`}
                        >
                          {count} {count === 1 ? "meal" : "meals"}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex justify-between">
                    <button type="button" onClick={() => setStep(1)} className="btn-secondary px-5 py-2.5 text-sm">Back</button>
                    <button type="button" onClick={() => setStep(3)} className="btn-primary px-6 py-3 text-sm">Next: Pick recipes</button>
                  </div>
                </section>
              )}

              {/* STEP 3: Pick Recipes */}
              {step === 3 && (
                <section className={`${panel} space-y-5`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-xl font-extrabold">3. Pick {effectiveTarget} recipes</h2>
                      <p className="text-sm text-gray-600 dark:text-gray-300">
                        {remaining > 0 ? `Choose ${remaining} more ${remaining === 1 ? "meal" : "meals"}` : "Your box is full!"} · {totalSelected}/{effectiveTarget} selected
                      </p>
                    </div>
                    <div className="h-2.5 w-36 overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800" role="progressbar" aria-valuenow={totalSelected} aria-valuemin={0} aria-valuemax={effectiveTarget}>
                      <div className="h-full bg-brand-orange transition-all" style={{ width: `${Math.min(100, (totalSelected / Math.max(1, effectiveTarget)) * 100)}%` }} />
                    </div>
                  </div>

                  {menuDetailQuery.isPending && <p role="status" className="text-sm">Loading recipes…</p>}
                  {!menuDetailQuery.isPending && eligibleMeals.length === 0 && (
                    <p className="text-sm text-gray-600 dark:text-gray-300">No recipes on this week's menu match this plan and serving size.</p>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    {eligibleMeals.map((item) => {
                      const chosen = meals.find((m) => m.productId === item.productId)?.quantity ?? 0;
                      const cap = Math.min(plan?.maxPerRecipe ?? 21, item.maxPerBox || Infinity);
                      const canAdd = item.availability !== "UNAVAILABLE" && totalSelected < effectiveTarget && chosen < cap;
                      return (
                        <article key={item.productId} className="flex flex-col rounded-2xl border border-gray-200 p-3 dark:border-gray-800">
                          {item.image && <img src={item.image} alt="" className="mb-3 aspect-[16/10] w-full rounded-xl object-cover" />}
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="font-bold">{item.name}</h3>
                            <button type="button" onClick={() => setInfoMeal(item)} aria-label={`Details for ${item.name}`} className="rounded-lg p-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">
                              <Info className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400">
                            {labelOf(diets, item.dietType)}
                            {item.cookTimeMinutes ? ` · ${item.cookTimeMinutes} min` : ""}
                            {item.premiumMinor > 0 ? ` · +${priceText(item.premiumMinor)} premium` : ""}
                          </p>
                          <div className="mt-auto flex items-center justify-between gap-2 pt-3">
                            <span className="text-xs font-semibold text-gray-500">{item.availability === "UNAVAILABLE" ? "Unavailable" : `Max ${cap}/box`}</span>
                            <div className="flex items-center gap-2">
                              {chosen > 0 && (
                                <button type="button" onClick={() => updateMealQty(item.productId, -1)} aria-label={`Remove one ${item.name}`} className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-300 dark:border-gray-700">
                                  <Minus className="h-4 w-4" aria-hidden="true" />
                                </button>
                              )}
                              {chosen > 0 && <span className="w-5 text-center text-sm font-bold">{chosen}</span>}
                              <button type="button" disabled={!canAdd} onClick={() => updateMealQty(item.productId, 1)} aria-label={`Add ${item.name}`} className="flex h-9 items-center gap-1 rounded-lg bg-brand-orange px-3 text-xs font-bold text-gray-950 disabled:opacity-40">
                                <Plus className="h-4 w-4" aria-hidden="true" /> {chosen ? "More" : "Add"}
                              </button>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>

                  <div className="flex justify-between">
                    <button type="button" onClick={() => setStep(2)} className="btn-secondary px-5 py-2.5 text-sm">Back</button>
                    <button type="button" disabled={totalSelected !== effectiveTarget} onClick={() => setStep(4)} className="btn-primary px-6 py-3 text-sm disabled:opacity-40">
                      Next: Customize
                    </button>
                  </div>
                </section>
              )}

              {/* STEP 4: Customize add-ons */}
              {step === 4 && (
                <section className={`${panel} space-y-5`}>
                  <h2 className="text-xl font-extrabold">4. Customize recipes & add-ons</h2>
                  {!plan?.allowAddOns && (
                    <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-700 dark:bg-gray-800 dark:text-gray-200">
                      This plan does not include optional add-ons. You can continue straight to review.
                    </p>
                  )}
                  <ul className="space-y-4">
                    {selectedDetails.map(({ productId, quantity, addOns, meta }) => {
                      const allowedAddOns = plan?.allowAddOns
                        ? (meta?.addOns ?? []).filter((a) => !plan.addOnCodes?.length || plan.addOnCodes.includes(a.id))
                        : [];
                      return (
                        <li key={productId} className="rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-bold">{quantity}× {meta?.name ?? "Recipe"}</p>
                              <p className="text-xs text-gray-500">Serving size: {effectiveServings} people</p>
                            </div>
                            <button type="button" onClick={() => updateMealQty(productId, -quantity)} className="text-xs font-semibold text-red-600 hover:underline">
                              <Trash2 className="inline h-3.5 w-3.5" aria-hidden="true" /> Remove
                            </button>
                          </div>
                          {allowedAddOns.length > 0 ? (
                            <div className="mt-3 space-y-2 border-t border-gray-100 pt-3 dark:border-gray-800">
                              <p className="text-xs font-bold uppercase tracking-wide text-gray-500">Optional add-ons (per kit)</p>
                              {allowedAddOns.map((extra) => {
                                const qty = addOns.find((a) => a.addOnId === extra.id)?.quantity ?? 0;
                                return (
                                  <div key={extra.id} className="flex items-center justify-between gap-2 text-sm">
                                    <span>{extra.name} (+{priceText(extra.priceMinor)})</span>
                                    <div className="flex items-center gap-2">
                                      <button type="button" disabled={!qty} onClick={() => updateAddOn(productId, extra.id, -1)} aria-label={`Decrease ${extra.name}`} className="h-8 w-8 rounded-lg border border-gray-300 disabled:opacity-40 dark:border-gray-700">-</button>
                                      <span className="w-5 text-center font-bold">{qty}</span>
                                      <button type="button" onClick={() => updateAddOn(productId, extra.id, 1)} aria-label={`Increase ${extra.name}`} className="h-8 w-8 rounded-lg border border-gray-300 dark:border-gray-700">+</button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          ) : plan?.allowAddOns ? (
                            <p className="mt-2 text-xs text-gray-500">No add-ons available for this recipe.</p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="flex justify-between">
                    <button type="button" onClick={() => setStep(3)} className="btn-secondary px-5 py-2.5 text-sm">Back</button>
                    <button type="button" onClick={() => setStep(5)} className="btn-primary px-6 py-3 text-sm">Next: Review & checkout</button>
                  </div>
                </section>
              )}

              {/* STEP 5: Review + One-time vs Subscription */}
              {step === 5 && (
                <section className={`${panel} space-y-6`}>
                  <h2 className="text-xl font-extrabold">5. Choose how to buy</h2>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      aria-pressed={purchase === "once"}
                      onClick={() => { setPurchase("once"); setAcceptedTerms(false); }}
                      className={`rounded-2xl border p-4 text-left ${purchase === "once" ? "border-brand-orange bg-brand-orange/10" : "border-gray-200 dark:border-gray-800"}`}
                    >
                      <p className="font-extrabold">One-time box</p>
                      <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">Add to your cart and check out once. No recurring commitment.</p>
                    </button>
                    <button
                      type="button"
                      disabled={!availableModes.length}
                      aria-pressed={purchase === "subscription"}
                      onClick={() => { setPurchase("subscription"); setAcceptedTerms(false); }}
                      className={`rounded-2xl border p-4 text-left disabled:opacity-45 ${purchase === "subscription" ? "border-brand-orange bg-brand-orange/10" : "border-gray-200 dark:border-gray-800"}`}
                    >
                      <p className="font-extrabold">Subscribe & repeat</p>
                      <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">
                        {availableModes.length ? "Schedule recurring boxes with full pause, skip, and cancel control." : "Subscriptions are currently unavailable for this plan."}
                      </p>
                    </button>
                  </div>

                  {purchase === "subscription" && (
                    <div className="space-y-4 rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
                      {!user || user.role !== "CUSTOMER" ? (
                        <div className="space-y-2 text-sm">
                          <p>Sign in with a customer account to set up a subscription. Your box choices are saved on this device.</p>
                          <Link to="/login" state={{ next: "/build-your-box" }} className="btn-primary inline-flex px-5 py-2 text-sm">Sign in</Link>
                        </div>
                      ) : (
                        <>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <label className="text-sm font-semibold">
                              Delivery frequency
                              <select value={effectiveFrequency} onChange={(e) => { setFrequency(e.target.value); setAcceptedTerms(false); }} className="mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 dark:border-gray-700 dark:bg-gray-800">
                                {(plan?.frequencies ?? []).map((freq) => <option key={freq} value={freq}>{subscriptionLabel(frequencies, freq)}</option>)}
                              </select>
                            </label>
                            <label className="text-sm font-semibold">
                              Billing mode
                              <select value={effectiveBillingMode} onChange={(e) => { setBillingMode(e.target.value); setAcceptedTerms(false); }} className="mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 dark:border-gray-700 dark:bg-gray-800">
                                {availableModes.map((mode) => <option key={mode} value={mode}>{subscriptionLabel(billingModes, mode)}</option>)}
                              </select>
                            </label>
                          </div>

                          <div>
                            <label className="text-sm font-semibold">
                              Delivery address
                              <select value={selectedAddress?.id ?? ""} onChange={(e) => { setAddressId(e.target.value); setDeliveryDate(""); setSlotId(""); setAcceptedTerms(false); }} className="mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 dark:border-gray-700 dark:bg-gray-800">
                                {addresses.length === 0 && <option value="">No saved addresses — add one in your dashboard</option>}
                                {addresses.map((addr) => <option key={addr.id} value={addr.id}>{addressName(addr)} — {addressLine(addr)}</option>)}
                              </select>
                            </label>
                            {addresses.length === 0 && <Link to="/dashboard?tab=addresses" className="mt-1 inline-block text-xs font-semibold text-brand-orange underline">Add a delivery address →</Link>}
                          </div>

                          {selectedAddress && (
                            <div className="grid gap-4 sm:grid-cols-2">
                              <label className="text-sm font-semibold">
                                First delivery date
                                <select value={activeDate} onChange={(e) => { setDeliveryDate(e.target.value); setSlotId(""); setAcceptedTerms(false); }} className="mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 dark:border-gray-700 dark:bg-gray-800">
                                  {bookableDates.length === 0 && <option value="">No bookable dates in this menu week</option>}
                                  {bookableDates.map((d) => <option key={d.date} value={d.date}>{dayText(d.date)}</option>)}
                                </select>
                              </label>
                              <label className="text-sm font-semibold">
                                Preferred window
                                <select value={activeSlotId} onChange={(e) => { setSlotId(e.target.value); setAcceptedTerms(false); }} className="mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 dark:border-gray-700 dark:bg-gray-800">
                                  {openSlots.length === 0 && <option value="">No windows available</option>}
                                  {openSlots.map((slot) => <option key={slot.id} value={slot.id}>{windowText(slot)}</option>)}
                                </select>
                              </label>
                            </div>
                          )}

                          <label className="flex items-start gap-2.5 text-sm">
                            <input type="checkbox" checked={useDefaults} onChange={(e) => setUseDefaults(e.target.checked)} className="mt-1 h-4 w-4 accent-brand-orange" />
                            <span>Use this meal selection as my default if I miss a future week's deadline (only when every meal remains available).</span>
                          </label>

                          {subQuoteQuery.isPending && <p role="status" className="text-xs">Calculating subscription quote…</p>}
                          {subQuoteQuery.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{subQuoteQuery.error.message}</p>}
                          {subQuoteQuery.data && (
                            <div className="space-y-3 rounded-2xl bg-gray-50 p-4 text-sm dark:bg-gray-800/70">
                              <p className="flex items-center gap-1.5 font-bold"><ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" /> Subscription agreement (policy v{subQuoteQuery.data.policyVersion})</p>
                              <p className="text-xs text-gray-600 dark:text-gray-300">
                                First delivery: <strong>{dayText(subQuoteQuery.data.startDate)}</strong> ({subQuoteQuery.data.window}) · Upcoming dates: {subQuoteQuery.data.nextDates.map(dayText).join(", ")}
                              </p>
                              {subQuoteQuery.data.amounts && (
                                <p className="text-base font-extrabold">
                                  {priceText(subQuoteQuery.data.amounts.totalMinor)} / box ({subQuoteQuery.data.amountsAre === "fixed" ? "fixed recurring charge" : "estimated total"})
                                </p>
                              )}
                              {subQuoteQuery.data.automatic && (
                                <p className="text-xs text-amber-800 dark:text-amber-200">
                                  First automatic charge around {closingText(subQuoteQuery.data.automatic.firstChargeAt)} IST · Up to {subQuoteQuery.data.automatic.totalCount} billing cycles.
                                </p>
                              )}
                              <ul className="list-disc space-y-1 pl-5 text-xs text-gray-700 dark:text-gray-300">
                                {subQuoteQuery.data.terms.map((sentence) => <li key={sentence}>{sentence}</li>)}
                              </ul>
                              {subQuoteQuery.data.problems?.length > 0 && (
                                <ul className="space-y-1 text-xs font-semibold text-red-700 dark:text-red-300">
                                  {subQuoteQuery.data.problems.map((p, i) => <li key={`${p.code}-${i}`}>{p.message}</li>)}
                                </ul>
                              )}
                              <label className="flex items-start gap-2.5 pt-2 text-sm font-semibold">
                                <input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} className="mt-1 h-4 w-4 accent-brand-orange" />
                                <span>
                                  I have read and accept these {effectiveBillingMode === "AUTO_RENEWAL" ? "automatic recurring billing" : "manual renewal"} and cancellation terms.
                                </span>
                              </label>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {actionError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{actionError}</p>}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button type="button" onClick={() => setStep(4)} className="btn-secondary px-5 py-2.5 text-sm">Back</button>
                    {purchase === "once" ? (
                      <button type="button" disabled={busy || !quote?.valid} onClick={handleAddToCart} className="btn-primary px-6 py-3 text-sm disabled:opacity-40">
                        {busy ? "Adding box…" : "Add box to cart"}
                      </button>
                    ) : (
                      <button type="button" disabled={busy || !subQuoteQuery.data?.valid || !acceptedTerms} onClick={handleSubscribe} className="btn-primary px-6 py-3 text-sm disabled:opacity-40">
                        {busy ? "Creating subscription…" : effectiveBillingMode === "AUTO_RENEWAL" ? "Continue to Razorpay authorization" : "Activate manual subscription"}
                      </button>
                    )}
                  </div>
                </section>
              )}
            </main>

            {/* Sticky Box Summary */}
            <aside className={`${panel} space-y-4 lg:sticky lg:top-24`} aria-label="Box summary">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-extrabold">Your box</h2>
                <button type="button" onClick={() => { setMeals([]); setAcceptedTerms(false); }} className="inline-flex items-center gap-1 text-xs font-semibold text-gray-500 hover:text-gray-900 dark:hover:text-white">
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reset
                </button>
              </div>
              {plan && (
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  <strong>{plan.name}</strong> · {effectiveServings} servings · {totalSelected}/{effectiveTarget} meals
                </p>
              )}
              {week && <p className="text-xs text-gray-500 dark:text-gray-400">{week.title} ({dayText(week.startDate)}–{dayText(week.endDate)})</p>}

              {selectedDetails.length > 0 ? (
                <ul className="space-y-2 border-y border-gray-100 py-3 text-sm dark:border-gray-800">
                  {selectedDetails.map(({ productId, quantity, addOns, meta }) => (
                    <li key={productId} className="flex justify-between gap-2">
                      <span className="truncate">{quantity}× {meta?.name ?? "Meal"}{addOns.length ? ` (+${addOns.reduce((s, a) => s + a.quantity, 0)} extra)` : ""}</span>
                      <button type="button" onClick={() => updateMealQty(productId, -1)} className="text-xs text-red-600 hover:underline">−</button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-y border-gray-100 py-3 text-xs text-gray-500 dark:border-gray-800">Select meals from the weekly menu to see live pricing from the server.</p>
              )}

              {boxQuoteQuery.isPending && totalSelected > 0 && <p role="status" className="text-xs">Updating server quote…</p>}
              {boxQuoteQuery.error && <p role="alert" className="text-xs text-red-700 dark:text-red-300">{boxQuoteQuery.error.message}</p>}
              {quote?.pricing && (
                <dl className="space-y-1.5 text-sm">
                  <div className="flex justify-between"><dt>Base box</dt><dd className="tabular-nums">{priceText(quote.pricing.baseMinor)}</dd></div>
                  {quote.pricing.savingMinor > 0 && <div className="flex justify-between text-emerald-700 dark:text-emerald-300"><dt>Subscription saving</dt><dd className="tabular-nums">−{priceText(quote.pricing.savingMinor)}</dd></div>}
                  {quote.pricing.surchargeMinor > 0 && <div className="flex justify-between"><dt>Premium meals</dt><dd className="tabular-nums">{priceText(quote.pricing.surchargeMinor)}</dd></div>}
                  {quote.pricing.addOnsMinor > 0 && <div className="flex justify-between"><dt>Add-ons</dt><dd className="tabular-nums">{priceText(quote.pricing.addOnsMinor)}</dd></div>}
                  <div className="flex justify-between border-t border-gray-200 pt-2 font-extrabold dark:border-gray-800"><dt>Box subtotal</dt><dd className="tabular-nums">{priceText(quote.pricing.subtotalMinor)}</dd></div>
                  {quote.pricing.deliveryMinor !== undefined && <div className="flex justify-between text-xs"><dt>Delivery (est.)</dt><dd className="tabular-nums">{priceText(quote.pricing.deliveryMinor)}</dd></div>}
                  {quote.pricing.taxMinor !== undefined && <div className="flex justify-between text-xs"><dt>Tax</dt><dd className="tabular-nums">{priceText(quote.pricing.taxMinor)}</dd></div>}
                </dl>
              )}
              {quote?.problems?.length > 0 && (
                <ul className="space-y-1 rounded-xl bg-amber-50 p-3 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
                  {quote.problems.map((p, i) => <li key={`${p.code}-${i}`}>{p.message}</li>)}
                </ul>
              )}
              <p className="text-[11px] text-gray-500 dark:text-gray-400">
                Quotes come from the server and do not reserve stock. Ingredients and delivery slots are held only when you prepare checkout.
              </p>
            </aside>
          </div>
        )}
      </div>

      {infoMeal && (
        <Dialog label={infoMeal.name} onClose={() => setInfoMeal(null)} className="m-auto w-full max-w-md rounded-3xl border border-gray-200 bg-white p-6 text-gray-900 shadow-xl dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
          <div className="space-y-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-lg font-extrabold">{infoMeal.name}</h2>
              <button type="button" onClick={() => setInfoMeal(null)} className="rounded-lg px-2 py-1 text-xs font-semibold hover:bg-gray-100 dark:hover:bg-gray-800">Close</button>
            </div>
            {infoMeal.image && <img src={infoMeal.image} alt="" className="h-44 w-full rounded-2xl object-cover" />}
            <p className="text-gray-700 dark:text-gray-200">{infoMeal.shortDescription}</p>
            <p className="text-xs text-gray-600 dark:text-gray-300">
              Allergens: {infoMeal.allergens?.reviewed
                ? (infoMeal.allergens.codes?.length ? infoMeal.allergens.codes.map((c) => labelOf(allergenLabels, c)).join(", ") : "None listed (reviewed)")
                : "Not confirmed"}
            </p>
            <Link to={`/product/${infoMeal.slug}`} className="btn-secondary inline-flex px-4 py-2 text-xs">Open full recipe page</Link>
          </div>
        </Dialog>
      )}
    </div>
  );
}
