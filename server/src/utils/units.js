// Recipes and stock calculate in one base unit per dimension: gram, millilitre, and piece. "pack"
// covers items that the source recipes list only as a sachet or pack, without a weight. It is
// counted like a piece and never converted to a weight.
export const units = Object.freeze({
  g: { base: "g", factor: 1 },
  kg: { base: "g", factor: 1000 },
  ml: { base: "ml", factor: 1 },
  l: { base: "ml", factor: 1000 },
  pc: { base: "pc", factor: 1 },
  pack: { base: "pack", factor: 1 },
});
export const baseUnits = [...new Set(Object.values(units).map(({ base }) => base))];
const counted = new Set(["pc", "pack"]);
export const isCounted = (unit) => counted.has(unit);

/*
 * Stock is kept in whole thousandths of the base unit ("milli"): 1 g is 1000, and 1 piece is 1000.
 * Integers add and subtract exactly, which decimal fractions in JavaScript do not. Only the reply to
 * a request turns them back into grams, millilitres, or pieces.
 */
const perUnit = 1000;
// 100 tonnes, 100,000 litres, or 100 million pieces in one record. Sums stay far below the safe integer limit.
export const maxMilli = 100_000_000 * perUnit;

/** Reads a decimal number exactly, digit by digit. Half of a thousandth and more rounds up when `round` is set. */
function exactMilli(amount, unit, round) {
  if (!Object.hasOwn(units, unit)) throw new RangeError(`Unsupported unit ${unit}.`);
  const [, whole, fraction = ""] = /^(\d+)(?:\.(\d+))?$/.exec(String(amount)) ?? [];
  if (whole === undefined) throw new RangeError("Expected a quantity of zero or more.");
  const scaled = BigInt(whole + fraction) * BigInt(units[unit].factor * perUnit);
  const divisor = 10n ** BigInt(fraction.length);
  if (!round && scaled % divisor) throw new RangeError(`Use steps of 0.001 ${units[unit].base} or more.`);
  const milli = (2n * scaled + divisor) / (2n * divisor);
  if (milli > BigInt(maxMilli)) throw new RangeError("This quantity is too large for one record.");
  return Number(milli);
}

/** A physical quantity that somebody measured or counted. It must be exact, and pieces must be whole. */
export function stockMilli(amount, unit, { allowZero = false } = {}) {
  const milli = exactMilli(amount, unit, false);
  if (!milli && !allowZero) throw new RangeError("Expected a quantity above zero.");
  if (isCounted(units[unit].base) && milli % perUnit) throw new RangeError("Enter whole pieces or packs.");
  return milli;
}

/** An amount from a recipe or add-on. Recipes may use half an onion, so pieces can be fractions here. */
export const recipeMilli = (amount, unit) => exactMilli(amount, unit, true);

/** Back to grams, millilitres, or pieces, for replies and messages only. */
export const fromMilli = (milli) => milli / perUnit;

/** `milli` × servings ÷ recipe servings, to the nearest thousandth. */
export function scaleMilli(milli, servings, recipeServings) {
  const product = BigInt(milli) * BigInt(servings), divisor = BigInt(recipeServings);
  return Number((2n * product + divisor) / (2n * divisor));
}

/** Nobody can put a part of a piece in a box, so pieces and packs round up. */
export const wholeMilli = (milli, unit) => isCounted(unit) ? Math.ceil(milli / perUnit) * perUnit : milli;

/** Adds or multiplies stock quantities and stops when the result could no longer be exact. */
export function safeMilli(value) {
  if (!Number.isSafeInteger(value)) throw new RangeError("Expected a safe stock quantity.");
  return value;
}

/** For recipe forms: the same amount in the base unit, with three decimals. */
export function toBaseQuantity(amount, unit) {
  const milli = recipeMilli(amount, unit);
  if (!milli) throw new RangeError("Expected a quantity above zero.");
  return { amount: fromMilli(milli), unit: units[unit].base };
}
