// Turns a saved coupon into form text and back. Rupees and percentages are typed as people write them.
import { checkWhole, orNull, problems, wholeNumber } from "./admin-forms.js";
import { parseRupees, priceText, rupeesInput } from "./money.js";

const india = 5.5 * 3_600_000;
/** A date for a text field, always in the time of India, wherever the administrator is. */
export const indiaInput = (date) => date ? new Date(+new Date(date) + india).toISOString().slice(0, 16) : "";
export const fromIndia = (text) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) ? new Date(`${text}:00+05:30`) : null;

// 12.5 percent are 1250 hundredths, exactly like 12.50 rupees are 1250 paise.
export const parsePercent = (text) => { const value = parseRupees(text); return value !== null && value >= 1 && value <= 10_000 ? value : null; };
export const discountText = ({ discountType, amountMinor, discountBasisPoints, maxDiscountMinor }) => discountType === "fixed" ? `${priceText(amountMinor)} off`
  : `${discountBasisPoints / 100}% off${maxDiscountMinor ? `, at most ${priceText(maxDiscountMinor)}` : ""}`;

const optionalText = (value) => value === undefined || value === null ? "" : String(value);

export function couponForm(coupon) {
  return {
    code: coupon?.code ?? "", description: coupon?.description ?? "", discountType: coupon?.discountType ?? "percentage",
    percent: rupeesInput(coupon?.discountBasisPoints), amount: rupeesInput(coupon?.amountMinor), maxDiscount: rupeesInput(coupon?.maxDiscountMinor),
    minimum: coupon?.minimumSubtotalMinor ? rupeesInput(coupon.minimumSubtotalMinor) : "", products: coupon?.products ?? [], categories: coupon?.categories ?? [],
    startsAt: indiaInput(coupon?.startsAt), expiresAt: indiaInput(coupon?.expiresAt), totalLimit: optionalText(coupon?.totalLimit), perCustomerLimit: optionalText(coupon?.perCustomerLimit),
    firstOrderOnly: coupon?.firstOrderOnly ?? false,
  };
}

/** The part that decides about the amount. The preview sends the same. */
export function couponRule(form) {
  const fixed = form.discountType === "fixed";
  return {
    discountType: form.discountType, amountMinor: fixed ? parseRupees(form.amount) : null, discountBasisPoints: fixed ? null : parsePercent(form.percent),
    maxDiscountMinor: !fixed && form.maxDiscount.trim() ? parseRupees(form.maxDiscount) : null, minimumSubtotalMinor: form.minimum.trim() ? parseRupees(form.minimum) : 0,
  };
}

/** `code` is part of the body only while the coupon is new. It never changes afterwards. */
export function couponBody(form) {
  return {
    code: form.code.trim().toUpperCase(), description: orNull(form.description), ...couponRule(form),
    productIds: form.products.map(({ id }) => id), categoryIds: form.categories.map(({ id }) => id), startsAt: fromIndia(form.startsAt)?.toISOString(), expiresAt: fromIndia(form.expiresAt)?.toISOString(),
    totalLimit: wholeNumber(form.totalLimit), perCustomerLimit: wholeNumber(form.perCustomerLimit), firstOrderOnly: form.firstOrderOnly,
  };
}

const rupees = (text, { required = false } = {}) => (required || text.trim()) && !(parseRupees(text) > 0) ? "Enter rupees above zero with at most two decimals, such as 100 or 99.50." : null;

/** The names match the fields of the API, so that its own answers land at the same place. */
export function couponProblems(form) {
  const fixed = form.discountType === "fixed", starts = fromIndia(form.startsAt), expires = fromIndia(form.expiresAt);
  const total = wholeNumber(form.totalLimit), each = wholeNumber(form.perCustomerLimit);
  const limit = (text) => text.trim() ? checkWhole(text, 1, 1_000_000, "Enter a whole number above zero, or leave it empty.") : null;
  return problems({
    code: /^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(form.code.trim().toUpperCase()) ? null : "Use 2 to 32 letters, digits, hyphens, or underscores.",
    amountMinor: fixed ? rupees(form.amount, { required: true }) : null, discountBasisPoints: !fixed && parsePercent(form.percent) === null ? "Enter a percentage from 0.01 to 100." : null,
    maxDiscountMinor: fixed ? null : rupees(form.maxDiscount), minimumSubtotalMinor: rupees(form.minimum),
    startsAt: starts ? null : "Choose when it starts.", expiresAt: !expires ? "Choose when it ends." : starts && expires <= starts ? "It must end after it starts." : null,
    totalLimit: limit(form.totalLimit), perCustomerLimit: limit(form.perCustomerLimit) ?? (total && each > total ? "It cannot be higher than the total number of uses." : null),
  });
}
