import { model, Schema } from "mongoose";
import { cuisines, dietaryConflicts, dietaryTags, dietTypes, difficulties, maxServings } from "../utils/catalog-fields.js";
import { baseUnits } from "../utils/units.js";
import {
  allergenCodes, boundedArray, documentOptions, embeddedOptions, integer, nutritionFacts, photo, quantity, reference, slug, text,
} from "./schema-fields.js";

const lineSchema = new Schema({
  ingredient: reference("Ingredient"),
  amount: quantity(),
  unit: { type: String, enum: baseUnits, required: true },
  note: text(200, false),
  // "fixed" stays the same for every serving count, such as one bay leaf for the whole pot.
  scaling: { type: String, enum: ["linear", "fixed"], required: true, default: "linear" },
}, embeddedOptions);

const stepSchema = new Schema({
  text: text(1000),
  photo: photo(),
  minutes: integer(1, 480, false),
  note: text(300, false),
}, embeddedOptions);

// The single source for how a meal is cooked and what is in it. Products only point here.
const recipeSchema = new Schema({
  slug: { ...slug(), immutable: true },
  name: text(120),
  description: text(2000, false),
  servings: integer(1, maxServings),
  ingredients: boundedArray(lineSchema, 1, 80),
  steps: boundedArray(stepSchema, 1, 40),
  equipment: boundedArray(text(80), 0, 20),
  prepMinutes: integer(0, 480, false),
  cookMinutes: integer(1, 480),
  difficulty: { type: String, enum: difficulties },
  cuisine: { type: String, enum: cuisines },
  spiceLevel: integer(1, 5),
  dietType: { type: String, enum: dietTypes, default: "unspecified", required: true },
  dietaryTags: boundedArray({ type: String, enum: dietaryTags }, 0, dietaryTags.length),
  nutrition: nutritionFacts(),
  allergenCodes: allergenCodes(),
  allergenReviewedAt: Date,
  crossContactNote: text(300, false),
  storageInstructions: text(500, false),
  shelfLifeDays: integer(1, 730, false),
  revision: { ...integer(1), default: 1 },
  active: { type: Boolean, required: true, default: true },
}, { ...documentOptions, optimisticConcurrency: true });

recipeSchema.pre("validate", function () {
  const ids = this.ingredients?.map((line) => String(line?.ingredient)) ?? [];
  if (new Set(ids).size !== ids.length) {
    this.invalidate("ingredients", "List each ingredient once. Use the note to describe how it is divided.");
  }
  const [conflict] = dietaryConflicts({ dietType: this.dietType, dietaryTags: this.dietaryTags, allergens: this.allergenCodes });
  if (conflict) this.invalidate("dietaryTags", conflict);
});

recipeSchema.index({ slug: 1 }, { unique: true });
recipeSchema.index({ active: 1, name: 1 });
recipeSchema.index({ "ingredients.ingredient": 1 });

export const Recipe = model("Recipe", recipeSchema);
