/** Client-side checks for a delivery address. The API validates the same rules again. */
const required = {
  recipientName: "Enter the recipient's name.",
  phone: "Enter a phone number.",
  building: "Enter the flat, house, or building.",
  line1: "Enter the street or area.",
  city: "Enter the city.",
  state: "Enter the state.",
  postalCode: "Enter the PIN code.",
};

/**
 * Brings the usual ways to write an Indian number to one form, like the API does. It checks how a
 * number is written, not whose number it is.
 */
export function normalizePhone(value) {
  const digits = value.replace(/[\s().-]/g, "").replace(/^00/, "+");
  if (/^0?[1-9]\d{9}$/.test(digits)) return `+91${digits.slice(-10)}`;
  return /^91[1-9]\d{9}$/.test(digits) ? `+${digits}` : digits.replace(/^\+910(?=[1-9]\d{9}$)/, "+91");
}
const possiblePhone = (value) => value.startsWith("+91") ? /^\+91[1-9]\d{9}$/.test(value) : /^\+[1-9]\d{7,14}$/.test(value);

export function normalizeAddress(input) {
  const address = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
  if (address.phone) address.phone = normalizePhone(address.phone);
  return address;
}

/** Returns a map of field name to message. An empty map means the address can be submitted. */
export function addressErrors(address) {
  const errors = Object.fromEntries(Object.entries(required).filter(([field]) => !address[field]));
  if (!errors.phone && !possiblePhone(address.phone)) errors.phone = "Enter a 10-digit phone number, or a number with its country code.";
  if (!errors.postalCode && !/^[1-9]\d{5}$/.test(address.postalCode)) errors.postalCode = "Enter a valid six-digit PIN code.";
  return errors;
}
