import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { privateWrite } from "@/lib/auth-client";
import { priceText } from "@/lib/catalogue";
import { newKey } from "@/lib/guest-cart";
import { actionLabels, orderLabel } from "@/lib/orders";

const button = "min-h-11 rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold disabled:opacity-50";
const field = "mt-1 block w-full rounded-lg border border-slate-700 bg-slate-950 p-2";

/** Where each action goes and what it sends, apart from the version of the order. */
const requests = {
  prepare: () => ["transition", { status: "preparing" }],
  issue: () => ["issue-inventory", {}],
  pack: () => ["transition", { status: "packed", packingConfirmed: true }],
  dispatch: () => ["transition", { status: "out_for_delivery" }],
  deliver: () => ["transition", { status: "delivered" }],
  "fail-delivery": (reason) => ["transition", { status: "delivery_failed", reason }],
  "report-exception": (reason) => ["transition", { status: "fulfillment_exception", reason }],
  resume: (reason) => ["resolve-exception", { action: "resume", reason }],
  reallocate: (reason) => ["resolve-exception", { action: "reallocate", reason }],
  cancel: (reason) => ["cancel", { reason }],
  "collect-cash": (_, order, reference) => ["cod-collection", { amountMinor: order.pricing.totalMinor, ...(reference && { reference }) }],
};

/** Actions that ask for something first. */
const forms = {
  pack: { confirm: "I packed this box and checked its contents." },
  issue: { note: "The stock on hand goes down. This cannot be undone." },
  deliver: { confirm: "The box was handed over to the customer." },
  dispatch: { confirm: "The box was handed over for delivery." },
  "fail-delivery": { reason: "What happened? The customer sees this." },
  "report-exception": { reason: "What is the problem? Only staff see this." },
  resume: { reason: "Why can the order continue? Only staff see this." },
  reallocate: { reason: "Note on the change. Only staff see this.", note: "Other batches of the same ingredients are set aside. No ingredient is exchanged for another." },
  cancel: { reason: "Cancellation reason shared with the customer" },
  "collect-cash": { confirm: "The cash for this order was received.", cash: true },
};

/** Only the actions that the API offers for this order. Nothing shows as done before the API confirms it. */
export default function OrderActions({ order, path, onChanged }) {
  const [open, setOpen] = useState(null);
  const [state, setState] = useState({});
  const sent = useRef({});

  async function run(action, reason, reference) {
    const [route, extra] = requests[action](reason, order, reference);
    // Cash is recorded once for an order, whatever its version.
    const body = action === "collect-cash" ? extra : { ...extra, version: order.version };
    // After a lost answer the same request keeps its key, so it is not done twice.
    const text = JSON.stringify([route, body]);
    if (sent.current.text !== text) sent.current = { text, key: newKey() };
    setState({ pending: action });
    try {
      const saved = await privateWrite(`${path}/${route}`, "POST", body, { idempotencyKey: sent.current.key });
      sent.current = {};
      setOpen(null);
      setState({ message: action === "issue" ? "Ingredients issued." : action === "collect-cash" ? "Cash collection recorded." : `Order is now ${orderLabel(saved.status).toLowerCase()}.` });
      onChanged();
    } catch (error) {
      if (error.status !== 0 && error.status < 500) sent.current = {};
      setState({ error });
      if (error.status === 409) onChanged();
    }
  }

  const form = open && order.actions.includes(open) ? forms[open] : null;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {order.actions.map((action, index) => (
          <button key={action} type="button" disabled={Boolean(state.pending)} aria-expanded={forms[action] ? open === action : undefined}
            className={index === 0 && action !== "cancel" ? "btn-primary disabled:opacity-50" : `${button} ${action === "cancel" ? "text-red-300" : ""}`}
            onClick={() => forms[action] ? setOpen(action) : run(action)}>
            {state.pending === action ? "Saving…" : actionLabels[action]}
          </button>
        ))}
        <button type="button" className={button} disabled={Boolean(state.pending)} onClick={onChanged}>Refresh order</button>
      </div>
      {!order.actions.length && <p className="text-sm text-slate-300">Nothing more to do for this order.</p>}
      {form && (
        <form key={open} aria-label={actionLabels[open]} className="space-y-3 rounded-lg border border-slate-700 p-3" onSubmit={(event) => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          void run(open, values.get("reason")?.trim(), values.get("reference")?.trim());
        }}>
          {form.note && <p className="text-sm text-amber-200">{form.note}</p>}
          {open === "cancel" && order.stockState === "consumed" && <p className="text-sm text-amber-200">These ingredients were already issued. They do not return to the stock on their own. If food goes back on the shelf, count its batch under Inventory.</p>}
          {form.cash && <>
            <p className="text-sm">Amount to record: <strong>{priceText(order.pricing.totalMinor)}</strong>, the total of the order.</p>
            <label className="block text-sm">Receipt or book reference (optional)<input type="text" name="reference" maxLength={120} className={field} /></label>
          </>}
          {form.reason && <label className="block text-sm">{form.reason}<textarea required name="reason" maxLength={300} className={field} /></label>}
          {form.confirm && <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-1" /> {form.confirm}</label>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="btn-primary disabled:opacity-50" disabled={Boolean(state.pending)}>{state.pending ? "Saving…" : `Yes, ${actionLabels[open].toLowerCase()}`}</button>
            <button type="button" className={button} disabled={Boolean(state.pending)} onClick={() => setOpen(null)}>Close</button>
          </div>
        </form>
      )}
      {state.error && <p role="alert" className="text-sm text-red-300">{state.error.message} {state.error.code === "BATCH_BLOCKED" && <Link className="font-semibold underline" to="/admin/inventory/reservations?attention=true">Open the reservations that need a decision</Link>}</p>}
      {state.message && <p role="status" className="text-sm text-emerald-300">{state.message}</p>}
    </div>
  );
}
