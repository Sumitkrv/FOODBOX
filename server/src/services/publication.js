import { nutrients } from "../utils/catalog-fields.js";
import { offerLimits } from "./pricing.js";

/**
 * Everything the admin sees before publishing. `required` items block publication. The others
 * publish, but customers then see that the information is not provided.
 */
export function publicationChecklist(kit, { categories, recipes, addOns, ingredients }) {
  const recipe = kit.recipe && recipes.get(String(kit.recipe));
  const variants = kit.configurations?.filter(({ enabled }) => enabled) ?? [];
  const offers = (kit.addOns ?? []).map((offer) => ({ offer, addOn: addOns.get(String(offer.addOn)) }));
  const lines = recipe?.ingredients.map(({ ingredient }) => ingredients.get(String(ingredient))) ?? [];
  const inactive = lines.filter((ingredient) => !ingredient?.active);
  const unusable = offers.filter(({ offer, addOn }) => addOn?.active && !variants.some(({ sku }) => offerLimits(offer, addOn, sku)));

  const check = (key, section, label, ok, message, required = true) => ({ key, section, label, ok: Boolean(ok), required, ...(!ok && { message }) });
  return [
    check("name", "basics", "Name", kit.name?.trim(), "Enter a product name."),
    check("description", "basics", "Description", kit.description?.trim(), "Write a description."),
    check("shortDescription", "basics", "Short description", kit.shortDescription?.trim(), "Cards show the start of the full description instead.", false),
    check("categories", "basics", "Active category", kit.categories?.some((id) => categories.get(String(id))?.status === "published"), "Choose at least one active category."),
    check("photos", "media", "Main image with a description", kit.photos?.[0]?.url && kit.photos[0].alt?.trim(), "Add an image and describe it for people who cannot see it."),
    check("recipe", "recipe", "Active recipe", recipe?.active, recipe ? "This recipe is archived. Restore it or choose another." : "Choose a recipe."),
    check("ingredients", "recipe", "Active ingredients", recipe && !inactive.length,
      recipe ? `Inactive: ${inactive.map((ingredient) => ingredient?.name ?? "a missing ingredient").join(", ")}.` : "The recipe provides these."),
    check("steps", "recipe", "Cooking steps", recipe?.steps.length, "The recipe provides these."),
    check("variants", "variants", "Active serving size with a price", variants.some(({ priceMinor }) => priceMinor > 0) && variants.every(({ priceMinor }) => priceMinor > 0),
      "Every active serving size needs a price above zero."),
    check("addOns", "addOns", "Add-ons fit a serving size", !unusable.length && offers.every(({ addOn }) => addOn),
      `Check: ${unusable.map(({ addOn }) => addOn.name).join(", ") || "a missing add-on"}.`),
    check("inactiveAddOns", "addOns", "Add-ons are active", offers.every(({ addOn }) => addOn?.active), "Customers do not see the inactive ones.", false),
    check("addOnIngredients", "addOns", "Add-ons list their ingredients", offers.every(({ addOn }) => !addOn?.active || addOn.ingredients?.length),
      `Stock cannot be checked, so customers cannot order: ${offers.filter(({ addOn }) => addOn?.active && !addOn.ingredients?.length).map(({ addOn }) => addOn.name).join(", ")}.`, false),
    check("diet", "diet", "Diet type", recipe && recipe.dietType !== "unspecified", "Customers see that it is not specified, and diet filters skip this product.", false),
    check("allergens", "diet", "Reviewed allergen list", recipe?.allergenReviewedAt, "Customers see that allergens have not been confirmed, and allergen filters skip this product.", false),
    check("nutrition", "diet", "Nutrition per serving", nutrients.some((name) => Number.isFinite(recipe?.nutrition?.[name])), "Customers see that it is not provided.", false),
    check("storage", "diet", "Storage instructions", recipe?.storageInstructions?.trim(), "Customers see that it is not provided.", false),
  ];
}

export const blockers = (checklist) => checklist.filter(({ ok, required }) => required && !ok);
