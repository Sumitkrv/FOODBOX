import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, CalendarDays, PauseCircle, PlayCircle, ShieldCheck, SkipForward, XCircle } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import PageHero from "@/components/ui/PageHero";
import { useAuth } from "@/context/auth-context";
import { privateGet } from "@/lib/auth-client";
import { priceText } from "@/lib/catalogue";
import { addressLine, addressName, closingText, dayText } from "@/lib/delivery-labels";
import { orderPath } from "@/lib/orders";
import { openSubscriptionCheckout } from "@/lib/razorpay";
import {
  cancelSubscription, chooseCycleMeals, fetchMenuWeek, fetchSubscription, fetchSubscriptions, pauseSubscription, renewSubscriptionCycle,
  resumeSubscription, skipSubscriptionCycle, updateSubscriptionPreferences, verifySubscriptionAuthorization,
} from "@/lib/subscription-api";
import {
  billingModes, boxEventLabel, cycleStatuses, frequencies, subscriptionLabel, subscriptionStatuses, subscriptionTone,
} from "@/lib/subscription-labels";

const panel = "rounded-3xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-gray-900 sm:p-6";

function CycleMealDialog({ subscription, cycle, onClose, onSaved }) {
  const menuQuery = useQuery({
    queryKey: ["public", "menu-week", cycle.menuId],
    queryFn: ({ signal }) => fetchMenuWeek(cycle.menuId, signal),
    enabled: Boolean(cycle.menuId),
  });
  const [selected, setSelected] = useState(() => cycle.meals.map((meal) => ({
    productId: meal.productId,
    quantity: meal.quantity,
    addOns: meal.addOns ?? [],
  })));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const count = selected.reduce((sum, m) => sum + m.quantity, 0);
  const target = subscription.mealsPerBox;
  const items = (menuQuery.data?.items ?? []).filter((item) => item.variants?.some((v) => v.servings === subscription.servings));

  function bump(productId, delta) {
    setError("");
    setSelected((prev) => {
      const existing = prev.find((m) => m.productId === productId);
      const next = (existing?.quantity ?? 0) + delta;
      if (next <= 0) return prev.filter((m) => m.productId !== productId);
      if (delta > 0 && count >= target) return prev;
      if (existing) return prev.map((m) => m.productId === productId ? { ...m, quantity: next } : m);
      return [...prev, { productId, quantity: next, addOns: [] }];
    });
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      const updated = await chooseCycleMeals(subscription.id, cycle.id, { version: cycle.version, meals: selected });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog label={`Choose meals for ${dayText(cycle.date)}`} onClose={onClose} className="m-auto w-full max-w-lg rounded-3xl border border-gray-200 bg-white p-6 text-gray-900 shadow-xl dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <h2 className="text-lg font-extrabold">Choose meals for {dayText(cycle.date)}</h2>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-xs font-semibold hover:bg-gray-100 dark:hover:bg-gray-800">Close</button>
        </div>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Selected {count} / {target} meals · Serving size: {subscription.servings}.
          {cycle.selectionDeadline && ` Deadline: ${closingText(cycle.selectionDeadline)} IST.`}
        </p>
        {subscription.billingMode === "AUTO_RENEWAL" && (
          <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
            Automatic renewal keeps a fixed charge, so meals with a surcharge and add-ons are not available here.
          </p>
        )}
        {menuQuery.isPending && <p role="status" className="text-sm">Loading this week's menu…</p>}
        {menuQuery.error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{menuQuery.error.message}</p>}
        <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {items.map((meal) => {
            const qty = selected.find((m) => m.productId === meal.productId)?.quantity ?? 0;
            const blockedAuto = subscription.billingMode === "AUTO_RENEWAL" && meal.premiumMinor > 0;
            return (
              <li key={meal.productId} className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 p-3 text-sm dark:border-gray-700">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{meal.name}</p>
                  <p className="text-xs text-gray-500">
                    {meal.availability === "UNAVAILABLE" ? "Unavailable" : blockedAuto ? "Premium surcharge (not in auto plan)" : meal.premiumMinor > 0 ? `+${priceText(meal.premiumMinor)} premium` : "Included"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" disabled={!qty} onClick={() => bump(meal.productId, -1)} aria-label={`Remove one ${meal.name}`} className="h-8 w-8 rounded-lg border border-gray-300 disabled:opacity-40 dark:border-gray-600">-</button>
                  <span className="w-5 text-center font-bold">{qty}</span>
                  <button type="button" disabled={count >= target || meal.availability === "UNAVAILABLE" || blockedAuto} onClick={() => bump(meal.productId, 1)} aria-label={`Add one ${meal.name}`} className="h-8 w-8 rounded-lg bg-brand-orange font-bold text-gray-950 disabled:opacity-40">+</button>
                </div>
              </li>
            );
          })}
        </ul>
        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button type="button" disabled={busy || count !== target} onClick={save} className="btn-primary px-5 py-2 text-sm disabled:opacity-40">
            {busy ? "Saving…" : "Save meal selection"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function ReasonDialog({ title, description, confirmLabel, onConfirm, onClose, danger = false }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim() || undefined);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog label={title} onClose={onClose} className="m-auto w-full max-w-md rounded-3xl border border-gray-200 bg-white p-6 text-gray-900 shadow-xl dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
      <div className="space-y-4 text-sm">
        <h2 className="text-lg font-extrabold">{title}</h2>
        <p className="text-gray-700 dark:text-gray-200">{description}</p>
        <label className="block font-semibold">
          Reason (optional)
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} className="mt-1 w-full rounded-xl border border-gray-300 bg-white p-3 dark:border-gray-700 dark:bg-gray-800" />
        </label>
        {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn-secondary px-4 py-2">Back</button>
          <button type="button" disabled={busy} onClick={submit} className={`rounded-xl px-5 py-2 font-bold text-white disabled:opacity-50 ${danger ? "bg-red-600 hover:bg-red-700" : "bg-gray-900 hover:bg-gray-800 dark:bg-brand-orange dark:text-gray-950"}`}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

export default function SubscriptionsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const listQuery = useQuery({
    queryKey: ["private", user.id, "subscriptions"],
    queryFn: ({ signal }) => fetchSubscriptions(signal),
  });
  const list = listQuery.data ?? [];
  const selectedId = params.get("id") && list.some((item) => item.id === params.get("id"))
    ? params.get("id")
    : list[0]?.id;

  const detailQuery = useQuery({
    queryKey: ["private", user.id, "subscription", selectedId],
    queryFn: ({ signal }) => fetchSubscription(selectedId, signal),
    enabled: Boolean(selectedId),
  });
  const addressesQuery = useQuery({
    queryKey: ["private", user.id, "addresses"],
    queryFn: ({ signal }) => privateGet("/users/me/addresses", { signal }),
    enabled: Boolean(selectedId),
  });

  const active = detailQuery.data;
  const addresses = addressesQuery.data ?? [];

  function applyUpdated(updated, message = "") {
    client.setQueryData(["private", user.id, "subscription", updated.id], updated);
    void client.invalidateQueries({ queryKey: ["private", user.id, "subscriptions"] });
    if (message) setActionNotice(message);
    setActionError("");
  }

  async function runAction(work, successText) {
    setBusy(true);
    setActionError("");
    setActionNotice("");
    try {
      const updated = await work();
      if (updated?.id) applyUpdated(updated, successText);
    } catch (error) {
      setActionError(error.message);
      void detailQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  async function handleAuthorize() {
    if (!active?.authorization) return;
    setBusy(true);
    setActionError("");
    try {
      const outcome = await openSubscriptionCheckout(active.authorization);
      if (outcome.outcome === "authorized") {
        const updated = await verifySubscriptionAuthorization(active.id, {
          razorpayPaymentId: outcome.response.razorpay_payment_id,
          razorpaySubscriptionId: outcome.response.razorpay_subscription_id,
          razorpaySignature: outcome.response.razorpay_signature,
        });
        applyUpdated(updated, "Authorization submitted. Final status reflects Razorpay's confirmed record.");
      } else if (outcome.failure) {
        setActionError(outcome.failure);
      }
    } catch (err) {
      setActionError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRenew(cycle) {
    setBusy(true);
    setActionError("");
    try {
      const checkout = await renewSubscriptionCycle(active.id, cycle.id, {});
      navigate(`/checkout?session=${encodeURIComponent(checkout.id)}`);
    } catch (err) {
      setActionError(err.message);
      void detailQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-brand-cream pb-20 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <PageHero
        title="My Subscriptions"
        subtitle="Manage upcoming deliveries, choose weekly meals, skip cycles, pause, or cancel future renewals."
        breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Subscriptions" }]}
      />

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-10 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-gray-600 dark:text-gray-300">
            Cancelling a subscription stops future boxes and charges. Already confirmed orders stay unchanged.
          </p>
          <Link to="/build-your-box" className="btn-primary px-5 py-2.5 text-sm">New box subscription</Link>
        </div>

        {listQuery.isPending && <p role="status">Loading your subscriptions…</p>}
        {listQuery.error && <p role="alert" className={`${panel} text-sm text-red-700 dark:text-red-300`}>{listQuery.error.message}</p>}

        {!listQuery.isPending && !listQuery.error && list.length === 0 && (
          <div className={`${panel} space-y-3 text-center`}>
            <CalendarDays className="mx-auto h-10 w-10 text-gray-400" aria-hidden="true" />
            <h2 className="text-xl font-extrabold">No subscriptions yet</h2>
            <p className="text-sm text-gray-600 dark:text-gray-300">Build a meal box and choose a weekly, fortnightly, or monthly schedule when subscriptions are open.</p>
            <div className="flex justify-center gap-3">
              <Link to="/weekly-menu" className="btn-secondary px-5 py-2.5 text-sm">View Weekly Menu</Link>
              <Link to="/build-your-box" className="btn-primary px-5 py-2.5 text-sm">Build Your Box</Link>
            </div>
          </div>
        )}

        {list.length > 0 && (
          <div className="grid items-start gap-6 lg:grid-cols-[1fr_2fr]">
            <aside className="space-y-3" aria-label="Your subscriptions">
              {list.map((sub) => (
                <button
                  key={sub.id}
                  type="button"
                  aria-pressed={sub.id === selectedId}
                  onClick={() => { setParams({ id: sub.id }); setActionError(""); setActionNotice(""); }}
                  className={`w-full rounded-2xl border p-4 text-left transition ${sub.id === selectedId
                    ? "border-brand-orange bg-brand-orange/10"
                    : "border-gray-200 bg-white hover:border-brand-orange/50 dark:border-gray-800 dark:bg-gray-900"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-extrabold">{sub.planName}</p>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${subscriptionTone(sub.status)}`}>
                      {subscriptionLabel(subscriptionStatuses, sub.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{sub.reference} · {subscriptionLabel(frequencies, sub.frequency)}</p>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {subscriptionLabel(billingModes, sub.billingMode)} · {priceText(sub.amounts.totalMinor)} ({sub.amountsAre})
                  </p>
                  {sub.nextDelivery && <p className="mt-1 text-xs font-semibold">Next: {dayText(sub.nextDelivery.date)}</p>}
                </button>
              ))}
            </aside>

            <main className="space-y-6">
              {detailQuery.isPending && <p role="status">Loading subscription details…</p>}
              {detailQuery.error && <p role="alert" className={`${panel} text-sm text-red-700 dark:text-red-300`}>{detailQuery.error.message}</p>}

              {active && (
                <>
                  <section className={`${panel} space-y-4`}>
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-2xl font-extrabold">{active.planName} (v{active.planVersion})</h2>
                          <span className={`rounded-full px-3 py-1 text-xs font-bold ${subscriptionTone(active.status)}`}>
                            {subscriptionLabel(subscriptionStatuses, active.status)}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
                          {active.reference} · {active.mealsPerBox} meals · Serves {active.servings} · {subscriptionLabel(frequencies, active.frequency)} · {subscriptionLabel(billingModes, active.billingMode)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xl font-extrabold">{priceText(active.amounts.totalMinor)}</p>
                        <p className="text-xs text-gray-500">{active.amountsAre === "fixed" ? "Fixed recurring charge" : "Estimated per box"}</p>
                      </div>
                    </div>

                    {active.nextPayment && (
                      <p className="rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950/50 dark:text-sky-200">
                        Next automatic charge: <strong>{priceText(active.nextPayment.amountMinor)}</strong> around <strong>{closingText(active.nextPayment.at)} IST</strong>.
                      </p>
                    )}
                    {active.pending && (
                      <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
                        Waiting for Razorpay to confirm your <strong>{active.pending.type.toLowerCase()}</strong> request (since {closingText(active.pending.since)} IST).
                      </p>
                    )}
                    {active.notice && (
                      <div role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-900 dark:bg-red-950/50 dark:text-red-200">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <p>{active.notice.message}</p>
                      </div>
                    )}
                    {active.setupPending && (
                      <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
                        Setting up automatic billing authorization with Razorpay. Refresh in a moment.
                      </p>
                    )}
                    {actionError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{actionError}</p>}
                    {actionNotice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{actionNotice}</p>}

                    <div className="flex flex-wrap gap-2.5 pt-2">
                      {active.actions.authorize && (
                        <button type="button" disabled={busy} onClick={handleAuthorize} className="btn-primary inline-flex items-center gap-2 px-4 py-2 text-sm">
                          <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Complete Razorpay authorization
                        </button>
                      )}
                      {active.paymentMethodUrl && (
                        <a href={active.paymentMethodUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm">
                          Update payment method at Razorpay
                        </a>
                      )}
                      {active.actions.pause && (
                        <button type="button" disabled={busy} onClick={() => setDialog({ type: "pause" })} className="btn-secondary inline-flex items-center gap-2 px-4 py-2 text-sm">
                          <PauseCircle className="h-4 w-4" aria-hidden="true" /> Pause
                        </button>
                      )}
                      {active.actions.resume && (
                        <button type="button" disabled={busy} onClick={() => runAction(() => resumeSubscription(active.id, { version: active.version }), "Resume requested.")} className="btn-primary inline-flex items-center gap-2 px-4 py-2 text-sm">
                          <PlayCircle className="h-4 w-4" aria-hidden="true" /> Resume
                        </button>
                      )}
                      {active.actions.changeAddress && addresses.length > 0 && (
                        <button type="button" disabled={busy} onClick={() => setDialog({ type: "address" })} className="btn-secondary px-4 py-2 text-sm">
                          Change address
                        </button>
                      )}
                      {active.actions.cancel && (
                        <button type="button" disabled={busy} onClick={() => setDialog({ type: "cancel" })} className="inline-flex items-center gap-2 rounded-xl border border-red-300 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40">
                          <XCircle className="h-4 w-4" aria-hidden="true" /> Cancel future renewals
                        </button>
                      )}
                    </div>
                  </section>

                  {/* Upcoming cycles */}
                  <section className={`${panel} space-y-4`}>
                    <h3 className="text-lg font-extrabold">Upcoming delivery cycles</h3>
                    {active.cycles.length === 0 ? (
                      <p className="text-sm text-gray-600 dark:text-gray-300">No upcoming deliveries scheduled right now.</p>
                    ) : (
                      <ul className="space-y-3">
                        {active.cycles.map((cycle) => (
                          <li key={cycle.id} className="rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="font-extrabold">{dayText(cycle.date)}{cycle.window ? ` · ${cycle.window}` : ""}</p>
                                {cycle.selectionDeadline && <p className="text-xs text-gray-500">Selection deadline: {closingText(cycle.selectionDeadline)} IST</p>}
                              </div>
                              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${subscriptionTone(cycle.status)}`}>
                                {subscriptionLabel(cycleStatuses, cycle.status)}
                              </span>
                            </div>
                            {cycle.reason && <p className="mt-2 text-xs text-amber-800 dark:text-amber-200">{cycle.reason.message}</p>}
                            {cycle.meals?.length > 0 && (
                              <p className="mt-2 text-sm text-gray-700 dark:text-gray-200">
                                {cycle.meals.map((m) => `${m.quantity}× ${m.name ?? "Meal"}`).join(", ")}
                                {cycle.selection === "DEFAULT" && <span className="ml-2 text-xs text-gray-500">(default box)</span>}
                              </p>
                            )}
                            {cycle.order && (
                              <p className="mt-2 text-xs">
                                Linked order: <Link to={orderPath(cycle.order.orderNumber)} className="font-bold text-brand-orange underline">{cycle.order.orderNumber}</Link>
                                {` · ${cycle.order.status}`}
                                {cycle.order.paymentStatus && ` · Payment: ${cycle.order.paymentStatus}`}
                              </p>
                            )}
                            <div className="mt-3 flex flex-wrap gap-2">
                              {cycle.can.choose && (
                                <button type="button" disabled={busy} onClick={() => setDialog({ type: "meals", cycle })} className="btn-secondary px-3 py-1.5 text-xs">
                                  {cycle.meals.length ? "Edit meals" : "Choose meals"}
                                </button>
                              )}
                              {cycle.can.pay && (
                                <button type="button" disabled={busy} onClick={() => handleRenew(cycle)} className="btn-primary px-3 py-1.5 text-xs">
                                  Complete payment
                                </button>
                              )}
                              {cycle.can.skip && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => runAction(() => skipSubscriptionCycle(active.id, cycle.id, { version: cycle.version }), `Skipped ${dayText(cycle.date)}.`)}
                                  className="inline-flex items-center gap-1 rounded-xl border border-gray-300 px-3 py-1.5 text-xs font-semibold hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800"
                                >
                                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" /> Skip delivery
                                </button>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  {/* History */}
                  <section className={`${panel} space-y-3`}>
                    <h3 className="text-lg font-extrabold">Activity history</h3>
                    {active.history.length === 0 ? (
                      <p className="text-sm text-gray-500">No recorded events yet.</p>
                    ) : (
                      <ul className="divide-y divide-gray-100 text-sm dark:divide-gray-800">
                        {active.history.map((entry, idx) => (
                          <li key={`${entry.at}-${idx}`} className="flex flex-wrap justify-between gap-2 py-2">
                            <span>
                              <strong>{boxEventLabel(entry.type)}</strong>
                              <span className="ml-2 text-xs text-gray-500">({entry.source})</span>
                              {entry.note && <span className="block text-xs text-gray-600 dark:text-gray-300">{entry.note}</span>}
                            </span>
                            <span className="text-xs text-gray-500">{closingText(entry.at)} IST</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </>
              )}
            </main>
          </div>
        )}
      </div>

      {dialog?.type === "meals" && active && (
        <CycleMealDialog subscription={active} cycle={dialog.cycle} onClose={() => setDialog(null)} onSaved={(updated) => applyUpdated(updated, "Meal selection updated.")} />
      )}
      {dialog?.type === "pause" && active && (
        <ReasonDialog
          title="Pause subscription"
          description={active.billingMode === "AUTO_RENEWAL"
            ? "We will ask Razorpay to pause automatic charges. Wait for confirmation before assuming billing stopped."
            : "Future unpaid cycles will be skipped while paused. Already confirmed orders stay unchanged."}
          confirmLabel="Pause subscription"
          onClose={() => setDialog(null)}
          onConfirm={(reason) => runAction(() => pauseSubscription(active.id, { version: active.version, reason }), "Pause request recorded.")}
        />
      )}
      {dialog?.type === "cancel" && active && (
        <ReasonDialog
          title="Cancel future renewals"
          description={active.billingMode === "AUTO_RENEWAL"
            ? "We will ask Razorpay to cancel future recurring charges. Already confirmed orders stay unchanged and are not automatically refunded."
            : "Future unpaid cycles will stop immediately. Already confirmed orders stay unchanged and are not automatically refunded."}
          confirmLabel="Cancel subscription"
          danger
          onClose={() => setDialog(null)}
          onConfirm={(reason) => runAction(() => cancelSubscription(active.id, { version: active.version, reason }), "Cancellation request recorded.")}
        />
      )}
      {dialog?.type === "address" && active && (
        <Dialog label="Change delivery address" onClose={() => setDialog(null)} className="m-auto w-full max-w-md rounded-3xl border border-gray-200 bg-white p-6 text-gray-900 shadow-xl dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-lg font-extrabold">Change delivery address</h2>
              <button type="button" onClick={() => setDialog(null)} className="rounded-lg px-2 py-1 text-xs font-semibold hover:bg-gray-100 dark:hover:bg-gray-800">Close</button>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-300">Applies to future unconfirmed deliveries only.</p>
            <ul className="space-y-2">
              {addresses.map((addr) => (
                <li key={addr.id}>
                  <button
                    type="button"
                    disabled={busy || addr.id === active.addressId}
                    onClick={async () => {
                      await runAction(() => updateSubscriptionPreferences(active.id, { version: active.version, addressId: addr.id }), "Delivery address updated.");
                      setDialog(null);
                    }}
                    className="w-full rounded-xl border border-gray-200 p-3 text-left text-sm hover:border-brand-orange disabled:opacity-50 dark:border-gray-700"
                  >
                    <strong>{addressName(addr)}</strong>{addr.id === active.addressId && " (current)"}<br />
                    <span className="text-xs text-gray-600 dark:text-gray-300">{addressLine(addr)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Dialog>
      )}
    </div>
  );
}
