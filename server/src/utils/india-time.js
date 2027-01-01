// Suppliers print a calendar date. FOODBOX works in India, which has one time zone without summer time.
const offset = (5 * 60 + 30) * 60_000;
const oneDay = 86_400_000;
export const timeZone = "Asia/Kolkata";

/** True for a real calendar date written as YYYY-MM-DD. 30 February is not one. */
export function isDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(+date) && date.toISOString().startsWith(value);
}

/** The first moment of a date in India. */
export const dayStart = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - offset);

/** The first moment after a date in India. Something that expires "on" a date can be used until then. */
export const dayEnd = (day) => new Date(+dayStart(day) + oneDay);

/** The calendar date in India at a moment. */
export const dayOf = (instant) => new Date(+instant + offset).toISOString().slice(0, 10);
export const addDays = (instant, days) => new Date(+instant + days * oneDay);

/** The moment of a clock time such as "18:30" on a date in India. */
export const momentOf = (day, time) => new Date(+dayStart(day) + (Number(time.slice(0, 2)) * 60 + Number(time.slice(3))) * 60_000);
/** The clock time in India at a moment, as HH:MM. */
export const timeOf = (instant) => new Date(+instant + offset).toISOString().slice(11, 16);
/** The calendar date a number of days after another one. */
export const dayAfter = (day, days) => dayOf(addDays(dayStart(day), days));
/** MON to SUN. A date has the same weekday everywhere, so no time zone is involved. */
export const weekdayOf = (day) => ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"][new Date(`${day}T00:00:00Z`).getUTCDay()];

const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone });
/** "6:00 pm to 9:00 pm", for orders and emails. */
export const windowText = ({ startsAt, endsAt }) => `${clock.format(new Date(startsAt))} to ${clock.format(new Date(endsAt))}`;
