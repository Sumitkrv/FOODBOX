// What a customer has chosen on a product page. The API checks and prices every choice again.
import { priceText } from "./money.js";

/** The size from the link, else the only one, else the cheapest one that can be ordered. It is always shown as selected. */
export function startingChoice(kit, wantedId) {
  const { variants } = kit;
  const byPrice = [...variants].sort((a, b) => Number(b.available) - Number(a.available) || a.priceMinor - b.priceMinor || a.servings - b.servings);
  return { variantId: (variants.find(({ id }) => id === wantedId) ?? byPrice[0])?.id ?? null, quantity: 1, extras: {} };
}

export const extrasFor = (kit, variantId) => kit.addOns.filter(({ variants }) => variants.includes(variantId));

/** Fits a choice to the current product. `removed` explains every extra that had to go or change. */
export function fitChoice(kit, choice) {
  const variant = kit.variants.find(({ id }) => id === choice.variantId) ?? null;
  const offered = new Map(extrasFor(kit, choice.variantId).map((addOn) => [addOn.id, addOn]));
  const extras = {}, removed = [];
  for (const [id, wanted] of Object.entries(choice.extras)) {
    const addOn = offered.get(id);
    const name = kit.addOns.find((entry) => entry.id === id)?.name ?? wanted.name;
    if (!addOn) {
      removed.push(`${name} was removed, because it is not offered with ${variant ? `“${variant.label}”` : "this selection"}.`);
      continue;
    }
    const quantity = Math.min(Math.max(wanted.quantity, addOn.minQuantity), addOn.maxQuantity);
    if (quantity !== wanted.quantity) removed.push(`${name} was changed to ${quantity}, because this meal allows ${addOn.minQuantity} to ${addOn.maxQuantity}.`);
    extras[id] = { name, quantity };
  }
  return { choice: { ...choice, variantId: variant?.id ?? null, extras }, variant, removed };
}

/** The price shown until the API has answered. It uses only prices the API sent. */
export function provisionalPrice(kit, { variantId, quantity, extras }) {
  const variant = kit.variants.find(({ id }) => id === variantId);
  if (!variant) return null;
  const lines = kit.addOns.filter(({ id }) => extras[id]).map(({ id, name, priceMinor }) => ({ id, name, quantity: extras[id].quantity, amountMinor: priceMinor * extras[id].quantity }));
  const kitMinor = variant.priceMinor + lines.reduce((sum, { amountMinor }) => sum + amountMinor, 0);
  return { baseMinor: variant.priceMinor, lines, kitMinor, subtotalMinor: kitMinor * quantity };
}

/** Says in words what changed for this choice between two versions of a product. Empty when nothing the customer chose is affected. */
export function explainChanges(before, after, choice) {
  const changes = [];
  const find = (kit, id) => kit.variants.find((variant) => variant.id === id);
  const old = find(before, choice.variantId), now = find(after, choice.variantId);
  if (old && !now) return [`“${old.label}” is no longer offered. Choose another serving size.`];
  if (old && now) {
    if (old.priceMinor !== now.priceMinor) changes.push(`“${now.label}” now costs ${priceText(now.priceMinor)} instead of ${priceText(old.priceMinor)}.`);
    if (old.servings !== now.servings) changes.push(`“${now.label}” now makes ${now.servings} servings instead of ${old.servings}.`);
    if (old.available && !now.available) changes.push(`“${now.label}” cannot be ordered at the moment.`);
  }
  const offered = new Map(extrasFor(after, choice.variantId).map((addOn) => [addOn.id, addOn]));
  for (const addOn of before.addOns.filter(({ id }) => choice.extras[id])) {
    const next = offered.get(addOn.id);
    if (next && next.priceMinor !== addOn.priceMinor) changes.push(`${next.name} now costs ${priceText(next.priceMinor)} instead of ${priceText(addOn.priceMinor)}.`);
  }
  return [...changes, ...fitChoice(after, choice).removed];
}
