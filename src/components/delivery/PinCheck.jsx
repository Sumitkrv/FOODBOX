import { useId, useState } from "react";
import { CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { priceText, useCatalogue } from "@/lib/catalogue";
import { longDayText } from "@/lib/delivery-labels";
import { pinPattern, savePin, useDeliveryPin } from "@/lib/delivery-pin";

const looks = {
  SERVICEABLE: [CircleCheck, "text-emerald-700 dark:text-emerald-300"], NOT_SERVICEABLE: [CircleX, "text-red-700 dark:text-red-300"], TEMPORARILY_UNAVAILABLE: [CircleAlert, "text-amber-800 dark:text-amber-200"],
};

/** What the API says about a PIN code right now. */
export function PinAnswer({ pin }) {
  const { data, error, pending, reload } = useCatalogue(pin ? `/delivery/serviceability?pincode=${pin}` : null, { live: true, fresh: true });
  if (!pin) return null;
  if (error) return <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error.message} <button type="button" onClick={reload} className="font-semibold underline">Try again</button></p>;
  if (pending) return <p role="status" className="text-sm">Checking {pin}…</p>;
  const [Icon, tone] = looks[data.status], { delivery } = data;
  const terms = delivery && [
    delivery.feeMinor ? `Delivery fee ${priceText(delivery.feeMinor)}` : "No delivery fee",
    delivery.feeMinor > 0 && delivery.freeFromMinor && `no fee from ${priceText(delivery.freeFromMinor)} of meal kits`,
    delivery.minimumSubtotalMinor > 0 && `smallest order ${priceText(delivery.minimumSubtotalMinor)}`,
  ].filter(Boolean).join(", ");
  return (
    <div role="status" className="flex gap-2 text-sm">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} aria-hidden="true" />
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold">{pin}{data.city && `, ${data.city}`}: {data.message}</p>
        {data.firstDate && <p>The first open delivery day is {longDayText(data.firstDate)}.</p>}
        {data.status === "SERVICEABLE" && <p>{terms}.</p>}
      </div>
    </div>
  );
}

/** Checks whether FOODBOX delivers to a PIN code. Only the PIN code is remembered, in this browser. */
export default function PinCheck({ onDone, autoFocus = false }) {
  const pin = useDeliveryPin();
  const id = useId();
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [checks, setChecks] = useState(0);
  const value = draft ?? pin;
  function check(event) {
    event.preventDefault();
    const next = value.replace(/\s/g, "");
    if (!pinPattern.test(next)) return void setError("Enter a six-digit PIN code.");
    setError("");
    setDraft(null);
    savePin(next);
    setChecks(checks + 1); // Asks again, also for the same PIN code.
    onDone?.();
  }
  return (
    <div className="space-y-3">
      <form onSubmit={check} noValidate className="flex flex-wrap items-end gap-2">
        <label className="min-w-32 flex-1 text-sm font-semibold">PIN code
          <input name="pincode" value={value} onChange={(event) => { setDraft(event.target.value); setError(""); }} inputMode="numeric" autoComplete="postal-code" maxLength={7} autoFocus={autoFocus}
            aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
            className="mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white p-2 text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-white" />
        </label>
        <button type="submit" className="btn-secondary">Check</button>
      </form>
      {error && <p id={`${id}-error`} role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <PinAnswer key={checks} pin={pin} />
      {pin && <button type="button" onClick={() => { savePin(""); setDraft(null); }} className="min-h-9 text-xs font-semibold underline">Forget this PIN code</button>}
    </div>
  );
}
