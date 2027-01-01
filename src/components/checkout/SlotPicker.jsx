import { CatalogueError } from "@/components/ui/CatalogueFeedback";
import { labelOf, priceText, useCatalogue } from "@/lib/catalogue";
import { closingText, dateStates, dayText, longDayText, slotStates, windowText } from "@/lib/delivery-labels";

const choice = (chosen, open) => `flex min-h-14 gap-3 rounded-2xl border p-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 ${chosen ? "border-cta bg-orange-50 dark:bg-orange-950/30" : "border-gray-200 dark:border-gray-700"} ${open ? "cursor-pointer hover:border-gray-400" : "cursor-not-allowed bg-gray-50 text-gray-600 dark:bg-gray-800/60 dark:text-gray-300"}`;

/**
 * The delivery day and the window. Which ones are open is always the answer of the API, loaded again
 * when the page gets the focus. Nothing is chosen for the customer.
 */
export default function SlotPicker({ postalCode, date, slotId, onDate, onSlot }) {
  const calendar = useCatalogue(`/delivery/slots?pincode=${postalCode}${date ? `&date=${date}` : ""}`, { live: true, keep: true, fresh: true });
  const { data } = calendar;
  if (calendar.pending) return <p role="status" className="text-sm">Loading delivery days…</p>;
  if (calendar.error) return <CatalogueError error={calendar.error} retry={calendar.reload} />;
  if (data.status !== "SERVICEABLE") return <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{data.message ?? "We do not deliver to the PIN code of this address."}</p>;
  const slots = data.date === date ? data.slots : null;
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className="mb-2 font-semibold">Day</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {data.dates.map((day) => {
            const open = day.state === "AVAILABLE";
            return (
              <label key={day.date} className={choice(day.date === date, open)}>
                <input type="radio" name="delivery-day" className="mt-0.5" value={day.date} checked={day.date === date} disabled={!open} onChange={() => onDate(day.date)} />
                <span><strong className="block">{dayText(day.date)}</strong><span className="text-xs">{labelOf(dateStates, day.state)}</span></span>
              </label>
            );
          })}
        </div>
        {data.dates.every(({ state }) => state !== "AVAILABLE") && <p role="status" className="mt-3 text-sm">No delivery window is open for this address right now. Look again later. Your cart is saved.</p>}
      </fieldset>
      {date && (
        <fieldset>
          <legend className="mb-2 font-semibold">Time on {longDayText(date)}</legend>
          {!slots ? <p role="status" className="text-sm">Loading delivery times…</p> : (
            <div className="grid gap-2 sm:grid-cols-2">
              {slots.map((slot) => {
                const open = slot.state === "AVAILABLE";
                return (
                  <label key={slot.id} className={choice(slot.id === slotId, open)}>
                    <input type="radio" name="delivery-slot" className="mt-0.5" value={slot.id} checked={slot.id === slotId} disabled={!open} onChange={() => onSlot(slot)} />
                    <span>
                      <strong className="block">{windowText(slot)}</strong>
                      <span className="block text-xs">{open ? `Book until ${closingText(slot.closesAt)}` : labelOf(slotStates, slot.state)}</span>
                      {slot.surchargeMinor > 0 && <span className="block text-xs">{priceText(slot.surchargeMinor)} extra for this time</span>}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
          {slots?.length === 0 && <p className="text-sm">There are no delivery windows on this day.</p>}
          {slots && slotId && slots.some(({ id, state }) => id === slotId && state !== "AVAILABLE") && <p role="alert" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">The time you chose is no longer available. Choose another one.</p>}
          <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">Times are in India time. A place is reserved only when you confirm your review.</p>
        </fieldset>
      )}
    </div>
  );
}
