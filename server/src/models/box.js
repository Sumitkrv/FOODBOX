import { Schema } from "mongoose";
import { maxAddOnQuantity } from "../utils/catalog-fields.js";
import { maxBoxMeals } from "../utils/subscription-fields.js";
import { boundedArray, embeddedOptions, integer, minorAmount, reference, slug, text } from "./schema-fields.js";

// The meals of a box as they were chosen. A cart, a subscription, and a cycle keep this shape.
export const boxMealSchema = new Schema({
  mealKit: reference("MealKit"),
  quantity: integer(1, maxBoxMeals),
  addOns: boundedArray(new Schema({ code: slug(), quantity: integer(1, maxAddOnQuantity) }, embeddedOptions), 0, 25),
  // A fingerprint of what was in one kit when it was chosen.
  seenRevision: text(16, false),
  name: text(120, false),
}, embeddedOptions);

export const boxMeals = (min = 1) => boundedArray(boxMealSchema, min, maxBoxMeals);

// A box in a cart. It is one thing: its meals are never edited as separate cart lines.
export const cartBoxSchema = new Schema({
  plan: reference("BoxPlan"),
  planVersion: integer(1),
  menu: reference("WeeklyMenu"),
  menuVersion: integer(1),
  servings: integer(1, 20),
  meals: boxMeals(),
  // The price of the box that the customer saw. It only points out a later change.
  seenTotalMinor: minorAmount(false),
  seenAt: Date,
}, { strict: "throw" });
