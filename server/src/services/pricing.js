import { maxKitQuantity } from "../utils/catalog-fields.js";

/** Integer paise only. Anything else is a programming or data error and must never reach a customer. */
export function multiplyMinor(amount, quantity) {
  const result = amount * quantity;
  if (!Number.isSafeInteger(amount) || amount < 0 || !Number.isSafeInteger(quantity) || quantity < 0 || !Number.isSafeInteger(result)) {
    throw new RangeError("Expected a safe amount in whole paise.");
  }
  return result;
}

export function sumMinor(amounts) {
  return amounts.reduce((sum, amount) => {
    const next = sum + multiplyMinor(amount, 1);
    if (!Number.isSafeInteger(next)) throw new RangeError("Expected a safe amount in whole paise.");
    return next;
  }, 0);
}

/** The quantities of one add-on that a product allows for a serving size, or null when it does not fit. */
export function offerLimits(offer, addOn, sku) {
  if (!addOn?.active || (offer.variants?.length && !offer.variants.includes(sku))) return null;
  const max = Math.min(offer.maxQuantity ?? addOn.maxPerKit, addOn.maxPerKit);
  return max >= addOn.minQuantity ? { min: addOn.minQuantity, max } : null;
}

/**
 * Prices one kit from stored records: serving size + Σ(add-on × its quantity per kit).
 * `selection` is what the customer chose. `problems` lists why it cannot be sold as chosen.
 */
export function priceSelection(kit, addOns, { sku, extras = [], quantity = 1 }) {
  const problems = [];
  const variant = kit?.configurations?.find((option) => option.sku === sku);
  if (!variant?.enabled) problems.push({ code: "VARIANT_UNAVAILABLE", message: "This serving size is no longer offered." });
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxKitQuantity) {
    problems.push({ code: "INVALID_QUANTITY", message: `Choose between 1 and ${maxKitQuantity} kits.` });
  }
  const bySlug = new Map(addOns.map((addOn) => [addOn.slug, addOn]));
  const lines = [];
  for (const { code, quantity: count } of [...extras].sort((a, b) => a.code < b.code ? -1 : 1)) {
    const addOn = bySlug.get(code);
    const offer = addOn && kit?.addOns?.find((entry) => String(entry.addOn) === String(addOn._id));
    const limits = offer && offerLimits(offer, addOn, sku);
    if (!limits) {
      problems.push({ code: "ADD_ON_UNAVAILABLE", addOnId: code, message: `${addOn?.name ?? "An extra"} is not available with this selection.` });
      continue;
    }
    if (!Number.isInteger(count) || count < limits.min || count > limits.max) {
      problems.push({
        code: "ADD_ON_QUANTITY", addOnId: code,
        message: limits.min === limits.max ? `${addOn.name} comes as ${limits.min} per kit.` : `Choose between ${limits.min} and ${limits.max} of ${addOn.name} per kit.`,
      });
      continue;
    }
    lines.push({ code, name: addOn.name, quantity: count, unitAmountMinor: addOn.priceMinor, addOn });
  }
  const baseMinor = variant?.priceMinor ?? 0;
  const addOnsMinor = sumMinor(lines.map((line) => multiplyMinor(line.unitAmountMinor, line.quantity)));
  const unitAmountMinor = sumMinor([baseMinor, addOnsMinor]);
  return { variant, addOns: lines, baseMinor, addOnsMinor, unitAmountMinor, problems };
}
