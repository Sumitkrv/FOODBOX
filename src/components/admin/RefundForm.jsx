import { useRef, useState } from "react";
import { privateWrite } from "@/lib/auth-client";
import { priceText } from "@/lib/catalogue";
import { newKey } from "@/lib/guest-cart";
import { parseRupees } from "@/lib/money";
import { refundTargets } from "@/lib/refund-targets";
import { Field } from "./fields";
import { ActionError, ConfirmDialog } from "./feedback";
import { panel, primary } from "./styles";

/** Returns money. The amount and reason are typed, then confirmed once more, and sent with one key. */
export default function RefundForm({ payment, onDone }) {
  const targets = refundTargets(payment);
  const offline = payment.method !== "online";
  const [form, setForm] = useState({ target: targets[0]?.[0] ?? "", amount: "", reason: "", reference: "" });
  const [state, setState] = useState({});
  const [asking, setAsking] = useState(null);
  const sent = useRef({});
  const set = (values) => { setForm((before) => ({ ...before, ...values })); setState({}); };
  const left = targets.find(([id]) => id === form.target)?.[2] ?? targets[0]?.[2] ?? 0;

  function check(event) {
    event.preventDefault();
    const amountMinor = parseRupees(form.amount);
    const problems = {
      ...(!(amountMinor >= 100) && { amount: "Enter rupees, at least 1." }),
      ...(amountMinor > left && { amount: `At most ${priceText(left)} can be refunded.` }),
      ...(form.reason.trim().length < 3 && { reason: "Say why, in a few words." }),
      ...(offline && form.reference.trim().length < 3 && { reference: "Give the number of the transfer or voucher." }),
    };
    if (Object.keys(problems).length) return setState({ problems });
    setState({});
    setAsking({
      amountMinor, reason: form.reason.trim(), ...(targets.some(([id]) => id && id === form.target) && { attemptId: form.target }),
      ...(offline && { offlineReference: form.reference.trim() }),
    });
  }

  async function send(body) {
    setAsking(null);
    // After a lost answer the same request keeps its key, so it cannot be refunded twice.
    const text = JSON.stringify(body);
    if (sent.current.text !== text) sent.current = { text, key: newKey() };
    setState({ pending: true });
    try {
      const refund = await privateWrite(`/admin/payments/${payment.id}/refunds`, "POST", body, { idempotencyKey: sent.current.key, timeoutMs: 30_000 });
      sent.current = {};
      setForm((before) => ({ ...before, amount: "", reason: "", reference: "" }));
      setState({ message: refund.status === "processed" ? "Refund recorded as processed." : refund.status === "failed" ? "The gateway refused this refund." : refund.status === "pending" ? "The gateway accepted the refund. It is not processed yet." : "The result is not known yet. It is being checked: do not send it again." });
    } catch (error) {
      if (error.status !== 0 && error.status < 500) sent.current = {};
      setState({ error });
    }
    onDone();
  }

  return (
    <section className={`${panel} space-y-3`} aria-label="Refund">
      <h2 className="text-lg font-bold">{offline ? "Record a refund that you paid back" : "Refund to the customer"}</h2>
      <p className="text-sm text-slate-400">{offline ? "Cash has no gateway. Return the money first, then record it here with its proof." : "The money goes back the way it was paid. It counts as refunded only when the gateway says it is processed."}</p>
      <form className="space-y-3" onSubmit={check} noValidate>
        {targets.length > 1 && <Field label="Which charge" options={targets.map(([id, label]) => [id, label])} value={form.target} onChange={(target) => set({ target })} />}
        <Field label="Amount (₹)" required inputMode="decimal" value={form.amount} error={state.problems?.amount} hint={`${priceText(left)} can still be refunded.`} onChange={(amount) => set({ amount })} />
        <Field label="Reason" required multiline maxLength={300} value={form.reason} error={state.problems?.reason} onChange={(reason) => set({ reason })} />
        {offline && <Field label="Reference of the returned money" required maxLength={120} value={form.reference} error={state.problems?.reference} onChange={(reference) => set({ reference })} />}
        <button type="submit" className={primary} disabled={state.pending}>{state.pending ? "Sending…" : offline ? "Review the record" : "Review the refund"}</button>
      </form>
      <ActionError error={state.error} />
      {state.message && <p role="status" className="text-sm text-emerald-300">{state.message}</p>}
      {asking && (
        <ConfirmDialog title={offline ? "Record this refund?" : "Refund this amount?"} confirm={`${offline ? "Record" : "Refund"} ${priceText(asking.amountMinor)}`} onCancel={() => setAsking(null)} onConfirm={() => void send(asking)}>
          <p>{priceText(asking.amountMinor)} for order <span className="break-all font-mono">{payment.orderNumber}</span>.</p>
          <p className="mt-2 break-words">Reason: {asking.reason}</p>
          <p className="mt-2">This cannot be undone.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
