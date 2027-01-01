/**
 * Splits a server-priced line into the parts a customer can add up:
 * (kit + each add-on × its quantity) × quantity = line amount.
 * Cart lines carry `unitAmountMinor`; quote and order lines carry `baseUnitAmountMinor`.
 * Display only. The API recalculates every amount at checkout.
 */
export function linePrice(item) {
  const addOnsMinor = item.addOns.reduce((sum, addOn) => sum + addOn.unitAmountMinor * (addOn.quantity ?? 1), 0);
  const baseMinor = item.baseUnitAmountMinor ?? item.unitAmountMinor - addOnsMinor;
  return { baseMinor, unitMinor: baseMinor + addOnsMinor, servings: item.servings ?? item.persons ?? null };
}

export const servingsText = (count) => `${count} ${count === 1 ? "serving" : "servings"}`;
