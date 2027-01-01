const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** Money is a whole number of paise everywhere. Only this function turns it into text. */
export const priceText = (minor) => money.format(minor / 100);

/** Turns "498" or "498.50" into paise without floating-point maths. Returns null for anything else. */
export function parseRupees(text) {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  return match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : null;
}

/** The reverse, for a text field: 49800 becomes "498" and 49850 becomes "498.50". */
export function rupeesInput(minor) {
  if (!Number.isInteger(minor)) return "";
  const paise = minor % 100;
  return `${(minor - paise) / 100}${paise ? `.${String(paise).padStart(2, "0")}` : ""}`;
}
