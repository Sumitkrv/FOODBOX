import { addDays, dayAfter, dayStart, dayOf } from "../utils/india-time.js";

/*
 * The dates of a subscription, without a database. A date is a calendar date in India. Occurrence number 0
 * is the first delivery. Every other date is worked out from the first one, so that nothing drifts: a
 * monthly plan that starts on 31 January delivers on the last day of February, and on 31 March again.
 */

const daysInMonth = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** The date of one occurrence. `number` counts from 0. */
export function occurrenceDate(startDate, frequency, number) {
  if (!Number.isInteger(number) || number < 0) throw new RangeError("Expected an occurrence number of 0 or more.");
  if (frequency === "WEEKLY") return dayAfter(startDate, 7 * number);
  if (frequency === "FORTNIGHTLY") return dayAfter(startDate, 14 * number);
  if (frequency !== "MONTHLY") throw new RangeError("Unknown delivery frequency.");
  const [year, month, day] = startDate.split("-").map(Number);
  const index = month - 1 + number, target = new Date(Date.UTC(year + Math.floor(index / 12), index % 12, 1));
  target.setUTCDate(Math.min(day, daysInMonth(target.getUTCFullYear(), target.getUTCMonth())));
  return target.toISOString().slice(0, 10);
}

/** The occurrences from `from` to `to`, both included. */
export function occurrencesBetween(startDate, frequency, from, to, limit = 60) {
  const found = [];
  for (let number = 0; found.length < limit && number < 5000; number += 1) {
    const date = occurrenceDate(startDate, frequency, number);
    if (date > to) break;
    if (date >= from) found.push({ number, date });
  }
  return found;
}

/** The first occurrence on or after a date. */
export function nextOccurrence(startDate, frequency, from) {
  for (let number = 0; number < 5000; number += 1) {
    const date = occurrenceDate(startDate, frequency, number);
    if (date >= from) return { number, date };
  }
  throw new RangeError("No occurrence was found.");
}

/** When the gateway charges for a delivery: some days before it, at ten in the morning in India. */
export const chargeMoment = (deliveryDate, leadDays) => new Date(+dayStart(deliveryDate) - leadDays * 86_400_000 + 10 * 3_600_000);

/** The last date that cycles are made for. */
export const horizonDate = (now, lookaheadDays) => dayOf(addDays(now, lookaheadDays));

/** How many boxes a month brings on average, as an exact fraction, for estimates only. */
export const perMonth = Object.freeze({ WEEKLY: [52, 12], FORTNIGHTLY: [26, 12], MONTHLY: [1, 1] });
