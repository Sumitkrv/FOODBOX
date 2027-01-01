// Turns delivery areas and slots into form text and back. The API checks everything again.
import { checkPrice, checkWhole, orNull, problems, wholeNumber } from "./admin-forms.js";
import { weekdays } from "./delivery-labels.js";
import { parseRupees, rupeesInput } from "./money.js";

const text = (value) => value === undefined || value === null ? "" : String(value);
const inWeekOrder = (days) => weekdays.map(([code]) => code).filter((code) => days.includes(code));
const allDays = weekdays.map(([code]) => code);
export const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
/** PIN codes separated by anything that is not a digit: commas, spaces, or lines. */
export const splitPins = (value) => [...new Set(value.split(/[^\dA-Za-z]+/).filter(Boolean))];
const wrongPins = (value) => splitPins(value).filter((pin) => !/^[1-9]\d{5}$/.test(pin));

/* ---------- Areas ---------- */

export const zoneForm = (zone) => ({
  name: zone?.name ?? "", pins: (zone?.postalCodes ?? []).join(", "), city: zone?.city ?? "", stateName: zone?.stateName ?? "",
  fee: rupeesInput(zone?.baseFeeMinor), minimum: zone?.minimumSubtotalMinor ? rupeesInput(zone.minimumSubtotalMinor) : "", freeFrom: rupeesInput(zone?.freeDeliveryFromMinor),
  leadTime: text(zone?.leadTimeMinutes), deliveryDays: zone?.deliveryDays ?? allDays, closedDates: zone?.closedDates ?? [], paused: zone?.paused ?? false, pauseNote: zone?.pauseNote ?? "", codAvailable: zone?.codAvailable ?? true,
});

export const zoneBody = (form) => ({
  name: form.name.trim(), postalCodes: splitPins(form.pins), city: orNull(form.city), stateName: orNull(form.stateName),
  baseFeeMinor: parseRupees(form.fee), minimumSubtotalMinor: form.minimum.trim() ? parseRupees(form.minimum) : 0, freeDeliveryFromMinor: form.freeFrom.trim() ? parseRupees(form.freeFrom) : null,
  leadTimeMinutes: wholeNumber(form.leadTime), deliveryDays: inWeekOrder(form.deliveryDays), closedDates: [...form.closedDates].sort(), paused: form.paused, pauseNote: orNull(form.pauseNote), codAvailable: form.codAvailable,
});

export function zoneProblems(form) {
  const wrong = wrongPins(form.pins);
  return problems({
    name: form.name.trim() ? null : "Enter a name.", postalCodes: !splitPins(form.pins).length ? "Add at least one PIN code." : wrong.length ? `Not a six-digit PIN code: ${wrong.slice(0, 3).join(", ")}` : null,
    baseFeeMinor: checkPrice(form.fee), minimumSubtotalMinor: checkPrice(form.minimum, { required: false }),
    freeDeliveryFromMinor: form.freeFrom.trim() && !(parseRupees(form.freeFrom) > 0) ? "Enter rupees above zero, or leave it empty." : null,
    leadTimeMinutes: checkWhole(form.leadTime, 0, 10_080, "Enter 0 to 10080 minutes, which is one week."), deliveryDays: form.deliveryDays.length ? null : "Choose at least one day.",
  });
}

/* ---------- Slots ---------- */

export const slotForm = (slot) => ({
  zone: slot?.zone ?? null, date: slot?.date ?? "", startTime: slot?.startTime ?? "", endTime: slot?.endTime ?? "",
  cutoff: slot ? String(Math.round((Date.parse(slot.startsAt) - Date.parse(slot.cutoffAt)) / 60_000)) : "", capacity: text(slot?.capacity), surcharge: slot?.surchargeMinor ? rupeesInput(slot.surchargeMinor) : "",
});

const slotNumbers = (form) => ({ capacity: wholeNumber(form.capacity), cutoffMinutes: wholeNumber(form.cutoff), surchargeMinor: form.surcharge.trim() ? parseRupees(form.surcharge) : 0 });
export const slotBody = (form) => ({ zoneId: form.zone?.id, date: form.date, startTime: form.startTime, endTime: form.endTime, ...slotNumbers(form) });

const checkTimes = ({ startTime, endTime }) => ({ startTime: startTime ? null : "Choose when it starts.", endTime: !endTime ? "Choose when it ends." : startTime && endTime <= startTime ? "It must end after it starts, on the same day." : null });
const checkNumbers = (form) => ({
  capacity: checkWhole(form.capacity, 0, 10_000, "Enter 0 to 10000 orders."), cutoffMinutes: checkWhole(form.cutoff, 0, 20_160, "Enter 0 to 20160 minutes, which is two weeks."),
  surchargeMinor: checkPrice(form.surcharge, { required: false }),
});
export const slotProblems = (form) => problems({ zoneId: form.zone ? null : "Choose the delivery area.", date: isDay(form.date) ? null : "Choose a date.", ...checkTimes(form), ...checkNumbers(form) });

/* ---------- Many slots at once ---------- */

export const planForm = () => ({ zone: null, from: "", to: "", days: allDays, windows: [{ startTime: "", endTime: "" }], cutoff: "", capacity: "", surcharge: "" });
export const planBody = (form) => ({ zoneId: form.zone?.id, from: form.from, to: form.to, days: inWeekOrder(form.days), windows: form.windows, ...slotNumbers(form) });
export function planProblems(form) {
  return problems({
    zoneId: form.zone ? null : "Choose the delivery area.", from: isDay(form.from) ? null : "Choose the first date.",
    to: !isDay(form.to) ? "Choose the last date." : isDay(form.from) && form.to < form.from ? "It cannot be before the first date." : null, days: form.days.length ? null : "Choose at least one day.",
    ...Object.fromEntries(form.windows.flatMap((window, index) => Object.entries(checkTimes(window)).map(([name, message]) => [`windows.${index}.${name}`, message]))), ...checkNumbers(form),
  });
}
