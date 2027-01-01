import { model, Schema } from "mongoose";
import { maxAddOnQuantity } from "../utils/catalog-fields.js";
import { boundedArray, documentOptions, embeddedOptions, integer, reference, skuPattern, slug, text } from "./schema-fields.js";

const wishlistSchema = new Schema({
  user: { ...reference("User"), immutable: true },
  mealKit: { ...reference("MealKit"), immutable: true },
  // The name when it was saved. A product that left the menu shows this, and nothing of its current draft.
  name: text(120, false),
  // The choice that came from the cart, so that it can go back unchanged.
  selection: new Schema({
    sku: { ...text(100), match: skuPattern },
    addOns: boundedArray(new Schema({ code: slug(), quantity: integer(1, maxAddOnQuantity) }, embeddedOptions), 0, 25),
  }, embeddedOptions),
}, documentOptions);

wishlistSchema.index({ user: 1, mealKit: 1 }, { unique: true });
wishlistSchema.index({ user: 1, createdAt: -1 });

export const Wishlist = model("Wishlist", wishlistSchema);
