/*
 * What may leave the API of an order or a checkout line. Each field is named, so a field that is added
 * to a record stays private until someone decides otherwise.
 */
const fields = [
  "_id", "mealKit", "slug", "name", "configurationSku", "configurationLabel", "recipeVersion", "servings", "quantity",
  "baseUnitAmountMinor", "addOns", "lineAmountMinor", "image", "discountMinor", "taxMinor", "totalMinor",
];
const boxOf = ({ ref, planName }) => ({ ref, planName });

export function itemView(item, { staff = false } = {}) {
  const line = item.toObject?.() ?? item;
  return {
    ...Object.fromEntries([...fields, ...(staff ? ["recipe"] : [])].filter((name) => line[name] !== undefined && line[name] !== null).map((name) => [name, line[name]])),
    ...(line.box?.ref && { box: boxOf(line.box) }),
  };
}
