/**
 * Part of a purchase cost in whole paise: cost × part ÷ received quantity. Half a paisa and more
 * rounds up. The cost belongs to the whole delivery, so a price per gram is never stored or rounded.
 * An unknown cost stays unknown and is returned as null.
 */
export function shareOfCost(costMinor, partMilli, receivedMilli) {
  if (costMinor === undefined || costMinor === null) return null;
  if (![costMinor, partMilli, receivedMilli].every((value) => Number.isSafeInteger(value) && value >= 0) || !receivedMilli) throw new RangeError("Expected a cost and quantities in whole units.");
  const received = BigInt(receivedMilli);
  const result = Number((2n * BigInt(costMinor) * BigInt(partMilli) + received) / (2n * received));
  if (!Number.isSafeInteger(result)) throw new RangeError("Expected a safe amount in whole paise.");
  return result;
}

/** The same rule inside a database query. Decimal numbers keep 34 digits, which is exact for these sizes. */
export const costShareExpression = (part) => ({ $toLong: { $floor: { $add: [
  { $divide: [{ $multiply: [{ $toDecimal: "$costMinor" }, { $toDecimal: part }] }, { $toDecimal: "$receivedMilli" }] }, { $toDecimal: "0.5" },
] } } });
