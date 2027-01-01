// Turns the text of the inventory forms into requests, and stock numbers into text. The API checks everything again.
import { orNull, problems } from "./admin-forms.js";
import { parseRupees } from "./money.js";

const number = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 6 });
const words = { pc: ["piece", "pieces"], pack: ["pack", "packs"] };

/** 1250 g becomes "1.25 kg", and 1 pc becomes "1 piece". The API always sends the base unit. */
export function quantityText(value, unit) {
  if (words[unit]) return `${number.format(value)} ${words[unit][Math.abs(value) === 1 ? 0 : 1]}`;
  const large = { g: "kg", ml: "l" }[unit];
  return large && Math.abs(value) >= 1000 ? `${number.format(value / 1000)} ${large}` : `${number.format(value)} ${unit}`;
}
/** A change, always with its sign. */
export const changeText = (value, unit) => value ? `${value > 0 ? "+" : "−"}${quantityText(Math.abs(value), unit)}` : "—";

const day = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "UTC" });
const moment = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
/** A calendar date such as "2027-01-31". It has no time zone and must not move by a day. */
export const dayText = (value) => value ? day.format(new Date(`${value}T00:00:00Z`)) : "";
export const momentText = (value) => value ? moment.format(new Date(value)) : "";
/** Today in India as YYYY-MM-DD, for date fields. */
export const today = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

const amount = (text) => /^\d{1,9}(\.\d{1,6})?$/.test(String(text).trim()) ? Number(text) : null;
const counted = (unit) => unit === "pc" || unit === "pack";
export function checkQuantity(text, unit, { allowZero = false } = {}) {
  const value = amount(text);
  if (value === null) return "Enter a number, such as 5 or 2.5.";
  if (!value && !allowZero) return "Enter a quantity above zero.";
  return counted(unit) && !Number.isInteger(value) ? "Pieces and packs must be whole." : null;
}

export const receiptForm = (ingredient = null) => ({
  ingredient, supplier: null, quantity: "", unit: ingredient?.displayUnit ?? ingredient?.baseUnit ?? "", cost: "", receivedOn: today(), manufacturedOn: "", expiresOn: "",
  lotNumber: "", receiptReference: "", reference: "", storageLocation: "", note: "",
});

/** Empty fields are left out. An unknown cost or date is never sent as zero or guessed. */
export function receiptBody(form) {
  const { ingredient, supplier, quantity, unit, cost } = form;
  const text = Object.fromEntries(["receivedOn", "manufacturedOn", "expiresOn", "lotNumber", "receiptReference", "reference", "storageLocation", "note"].map((name) => [name, orNull(form[name])]).filter(([, value]) => value));
  return { ingredientId: ingredient.id, ...(supplier && { supplierId: supplier.id }), quantity: Number(quantity), unit, ...(cost.trim() && { costMinor: parseRupees(cost) }), ...text };
}

export function receiptProblems({ ingredient, quantity, unit, cost, receivedOn, manufacturedOn, expiresOn, reference }, now = today()) {
  if (!ingredient) return { ingredientId: "Choose an ingredient." };
  return problems({
    quantity: checkQuantity(quantity, unit), costMinor: cost.trim() && parseRupees(cost) === null ? "Enter rupees with at most two decimals, or leave it empty." : null,
    receivedOn: !receivedOn ? "Enter the delivery date." : receivedOn > now ? "The delivery date cannot be in the future." : null,
    manufacturedOn: manufacturedOn && receivedOn && manufacturedOn > receivedOn ? "It cannot be made after it was delivered." : null,
    expiresOn: !expiresOn && ingredient.expiryPolicy !== "non-expiring" ? "Enter the date from the package." : expiresOn && expiresOn < now ? "This stock has already expired and cannot be received." : null,
    reference: reference.trim() && !/^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/.test(reference.trim()) ? "Use letters, digits, and hyphens." : null,
  });
}

export const adjustForm = (unit) => ({ type: "COUNT", quantity: "", unit, wasteReason: "", reason: "" });
export const adjustBody = ({ type, quantity, unit, wasteReason, reason }, version) => ({ version, type, quantity: Number(quantity), unit, ...(type === "WASTE" && { wasteReason }), reason: reason.trim() });
export const adjustProblems = ({ type, quantity, unit, wasteReason, reason }) => problems({
  quantity: checkQuantity(quantity, unit, { allowZero: type === "COUNT" }), wasteReason: type === "WASTE" && !wasteReason ? "Choose why it was thrown away." : null, reason: reason.trim() ? null : "Say in a few words what happened.",
});

/** Thresholds of an ingredient. Empty means "nobody set one", which is not the same as zero. */
export const checkThreshold = (text) => text.trim() && amount(text) === null ? "Enter a number, or leave it empty." : null;
export const orAmount = (text) => text.trim() ? amount(text) : null;
