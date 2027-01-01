import { createHash } from "node:crypto";
import { lineAddOns } from "../models/cart.js";
import { MealKit } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { maxKitQuantity } from "../utils/catalog-fields.js";
import { productRevision } from "./catalog.js";
import { loadReferences, recipeAllergens } from "./catalog-facts.js";
import { multiplyMinor, priceSelection } from "./pricing.js";
import { readPool } from "./stock-allocation.js";
import { kitNeeds, kitsPossible, sumNeeds } from "./stock-requirements.js";

const leftMenu = "A meal kit that left the menu";

/**
 * A fingerprint of what the customer gets in one kit, without its price: the size, the food, the diet,
 * and the allergens. A corrected typing mistake in a recipe does not change it.
 */
function contentRevision({ variant, addOns, recipe, ingredients }) {
  const food = (lines) => lines.map(({ ingredient, amount, unit, scaling }) => [String(ingredient), amount, unit, scaling]).sort();
  const allergens = recipeAllergens(recipe, ingredients);
  const content = [
    variant.sku, variant.servings, recipe.servings, recipe.dietType, food(recipe.ingredients), allergens.codes,
    addOns.map(({ code, quantity, addOn }) => [code, quantity, food(addOn.ingredients ?? []), [...addOn.allergenCodes ?? []].sort()]),
  ];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex").slice(0, 16);
}

const structural = { VARIANT_UNAVAILABLE: "VARIANT_UNAVAILABLE", ADD_ON_UNAVAILABLE: "ADD_ON_UNAVAILABLE", ADD_ON_QUANTITY: "ADD_ON_UNAVAILABLE", INVALID_QUANTITY: "QUANTITY_LIMIT" };

/** What the price and the stock cannot repair: the choice itself is not possible as it is. */
function choiceProblems({ kit, recipe, priced }) {
  if (kit?.status !== "published" || !recipe) return [{ code: "PRODUCT_UNAVAILABLE", message: "This meal kit is no longer offered." }];
  return priced.problems.map(({ code, message }) => ({ code: structural[code], message }));
}

function stockProblem({ known, possible, alone, quantity }) {
  if (!known) return { code: "UNKNOWN_AVAILABILITY", message: "We cannot confirm the stock of this selection right now." };
  if (possible >= quantity) return null;
  const message = !possible ? "This selection cannot be prepared right now." : `Only ${possible} ${possible === 1 ? "kit" : "kits"} of this selection can be prepared right now.`;
  return { code: "INSUFFICIENT_STOCK", message: alone >= quantity ? `${message} Other meals in your cart need the same ingredients.` : message };
}

/**
 * Prices and checks every line from stored records. Nothing here comes from the browser except the
 * choice itself. The lines share one pool of ingredients, so two meals with paneer cannot both count
 * on the same paneer. This only reads: stock is reserved when a checkout is prepared. `until` is when
 * the food must still be usable. `credit` is what this customer's own checkout holds already, so that
 * nobody is told that the last kit is gone because of their own hold.
 */
export async function measureLines(items, session = null, { until, credit } = {}) {
  const ids = [...new Set(items.map((item) => String(item.mealKit)))];
  if (!ids.length) return { lines: [], pool: new Map() };
  const kits = await MealKit.find({ _id: { $in: ids } }).select("slug name photos recipe status categories configurations addOns").session(session).lean();
  const references = await loadReferences(kits, session, { withAddOns: true });
  const addOns = [...references.addOns.values()], { ingredients } = references;
  const byId = new Map(kits.map((kit) => [String(kit._id), kit]));
  const chosen = items.map((item) => {
    const kit = byId.get(String(item.mealKit)), recipe = kit?.recipe && references.recipes.get(String(kit.recipe));
    const priced = priceSelection(kit, addOns, { sku: item.configurationSku, extras: lineAddOns(item), quantity: item.quantity });
    const problems = choiceProblems({ kit, recipe, priced });
    const { needs, gaps } = problems.length ? { needs: new Map(), gaps: [] } : kitNeeds({ recipe, servings: priced.variant.servings, addOns: priced.addOns, ingredients });
    return { item, kit, recipe, priced, problems, known: !gaps.length, needs: gaps.length ? new Map() : needs, quantity: item.quantity };
  });
  const pool = await readPool([...new Set(chosen.flatMap(({ needs }) => [...needs.keys()]))], until, session);
  const total = sumNeeds(chosen);
  for (const id of total.keys()) if (credit?.has(id)) pool.set(id, (pool.get(id) ?? 0) + credit.get(id));

  const lines = chosen.map(({ item, kit, recipe, priced, problems, known, needs, quantity }) => {
    const possibleChoice = !problems.length;
    // What is left for this line when every other line gets what it asks for.
    const others = new Map([...needs].map(([id, { milli }]) => [id, (pool.get(id) ?? 0) - total.get(id).milli + milli * quantity]));
    const possible = needs.size ? kitsPossible(others, needs) : 0;
    const unitAmountMinor = possibleChoice ? priced.unitAmountMinor : null;
    const revision = possibleChoice ? contentRevision({ variant: priced.variant, addOns: priced.addOns, recipe, ingredients }) : null;
    const stock = possibleChoice ? stockProblem({ known, possible, alone: needs.size ? kitsPossible(pool, needs) : 0, quantity }) : null;
    const { seenUnitMinor, seenRevision } = item;
    const newPrice = possibleChoice && Number.isInteger(seenUnitMinor) && seenUnitMinor !== unitAmountMinor;
    const newContent = possibleChoice && Boolean(seenRevision) && seenRevision !== revision;
    const issues = [
      ...problems, ...(stock ? [stock] : []),
      ...(newContent ? [{ code: "REVIEW_REQUIRED", message: "What is in this kit changed after you chose it. Check the serving size, the ingredients, and the allergens." }] : []),
      ...(newPrice ? [{ code: "PRICE_CHANGED", message: "The price per kit changed after you chose it." }] : []),
    ];
    const published = kit?.status === "published";
    const offered = new Set(priced.addOns.map(({ code }) => code));
    return {
      id: String(item._id),
      // A draft or archived product shows only the name the customer already knew.
      kit: published ? { id: String(kit._id), slug: kit.slug, name: kit.name, ...(kit.photos?.[0]?.url && { image: kit.photos[0].url }) } : { id: String(item.mealKit), name: item.name ?? leftMenu },
      sku: item.configurationSku, ...(priced.variant && published && { label: priced.variant.label, servings: priced.variant.servings }),
      quantity,
      addOns: priced.addOns.map(({ code, name, quantity: count, unitAmountMinor: price }) => ({ code, name, quantity: count, unitAmountMinor: price })),
      // Extras that cannot come along. They stay part of the line until the customer removes them.
      missingAddOns: lineAddOns(item).filter(({ code }) => !offered.has(code)),
      baseUnitAmountMinor: possibleChoice ? priced.baseMinor : null, unitAmountMinor,
      lineAmountMinor: possibleChoice ? multiplyMinor(unitAmountMinor, quantity) : null,
      ...(newPrice && { previousUnitAmountMinor: seenUnitMinor }),
      maxQuantity: Math.min(maxKitQuantity, Math.max(0, possible)),
      revision, state: issues[0]?.code ?? "VALID", issues,
      // For the API itself. `publicLine` leaves these out.
      productId: String(item.mealKit), categoryIds: (kit?.categories ?? []).map(String), recipeVersion: recipe?.revision, recipeId: recipe && String(recipe._id), needs,
      blocker: [...problems, ...(stock ? [stock] : [])][0] ?? null, shared: stock?.code === "INSUFFICIENT_STOCK" && kitsPossible(pool, needs) >= quantity,
      pageRevision: () => kit && productRevision(kit, references),
    };
  });
  return { lines, pool };
}

export const measureCart = async (items, session, options) => (await measureLines(items, session, options)).lines;

const internal = ["productId", "categoryIds", "recipeVersion", "recipeId", "needs", "blocker", "shared", "pageRevision"];
export const publicLine = (line) => Object.fromEntries(Object.entries(line).filter(([name]) => !internal.includes(name)));

/** Refuses a line that cannot be ordered as chosen. A new price alone is no reason: the customer sees it now. */
export function requireOrderable(line) {
  if (!line.blocker) return;
  const { code, message } = line.blocker, text = `${line.kit.name} — ${message}`;
  if (code === "PRODUCT_UNAVAILABLE") throw new AppError(404, "PRODUCT_NOT_FOUND", message);
  if (code === "QUANTITY_LIMIT") throw new AppError(422, "QUANTITY_LIMIT", message);
  if (code === "UNKNOWN_AVAILABILITY") throw new AppError(409, "STOCK_UNKNOWN", text);
  if (code === "INSUFFICIENT_STOCK") throw new AppError(409, "STOCK_UNAVAILABLE", text);
  throw new AppError(422, "INVALID_SELECTION", text);
}
