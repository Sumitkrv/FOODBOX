import { labelOf } from "./catalogue-labels.js";

// Words for delivery areas, slots, and checkouts. A unit test compares the codes with the API.
export const addressLabels = [["HOME", "Home"], ["WORK", "Work"], ["OTHER", "Other"]];
export const weekdays = [["MON", "Monday"], ["TUE", "Tuesday"], ["WED", "Wednesday"], ["THU", "Thursday"], ["FRI", "Friday"], ["SAT", "Saturday"], ["SUN", "Sunday"]];
export const recordStates = [["active", "Active"], ["inactive", "Inactive"], ["archived", "Archived"]];
export const slotViews = [["upcoming", "Upcoming"], ["past", "Past"], ["inactive", "Switched off"], ["archived", "Archived"]];
export const slotStates = [["AVAILABLE", "Available"], ["FULL", "Full"], ["CLOSED", "Past cutoff"], ["UNAVAILABLE", "Unavailable"]];
export const dateStates = [...slotStates, ["NO_DELIVERY", "No deliveries"], ["NO_SLOTS", "No windows"]];
export const serviceStates = ["SERVICEABLE", "NOT_SERVICEABLE", "TEMPORARILY_UNAVAILABLE"];
export const checkoutStates = ["HELD", "CANCELLED", "EXPIRED", "INVALIDATED", "CONSUMED"];

const day = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const longDay = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
const moment = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });

/** "2030-01-11" is a calendar date in India. It must not shift with the time zone of the browser. */
const calendarDate = (date) => new Date(`${date}T00:00:00Z`);
export const dayText = (date) => day.format(calendarDate(date));
export const longDayText = (date) => longDay.format(calendarDate(date));
export const clockText = (instant) => clock.format(new Date(instant));
export const closingText = (instant) => moment.format(new Date(instant));
export const windowText = ({ startsAt, endsAt }) => `${clockText(startsAt)} to ${clockText(endsAt)}`;

export const addressLine = (address) => [address.building, address.line1, address.line2, address.locality, address.landmark, address.city, address.state, address.postalCode].filter(Boolean).join(", ");
export const addressName = (address) => address.labelName || (address.label ? labelOf(addressLabels, address.label) : address.recipientName);

/** "14:05" for the time that is left. A part of a second still counts, so it reaches 0:00 only at the end. */
export function timeLeftText(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
