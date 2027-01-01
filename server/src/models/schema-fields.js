import { Schema } from "mongoose";
import { allergens, nutrients } from "../utils/catalog-fields.js";

export const documentOptions = { timestamps: true, strict: "throw" };
export const embeddedOptions = { _id: false, strict: "throw" };
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const skuPattern = /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/;
export const digestPattern = /^[a-f0-9]{64}$/;

export function text(maxlength, required = true) {
  return { type: String, trim: true, maxlength, required };
}

export function slug(maxlength = 80, required = true) {
  return { ...text(maxlength, required), match: slugPattern };
}

export function reference(ref, required = true) {
  return { type: Schema.Types.ObjectId, ref, required };
}

export function integer(min, max = Number.MAX_SAFE_INTEGER, required = true) {
  return {
    type: Number,
    min,
    max,
    required,
    validate: { validator: Number.isSafeInteger, message: "Expected a safe integer." },
  };
}

export function minorAmount(required = true) {
  return integer(0, Number.MAX_SAFE_INTEGER, required);
}

// Recipe amounts can be fractional, unlike money and stock counts.
export function quantity() {
  return {
    type: Number,
    required: true,
    min: 0.001,
    max: 100_000,
    validate: { validator: Number.isFinite, message: "Expected a finite ingredient quantity." },
  };
}

export function currency() {
  return { type: String, enum: ["INR"], required: true, default: "INR" };
}

export function boundedArray(item, min, max) {
  return {
    type: [item],
    default: min === 0 ? [] : undefined,
    required: min > 0,
    validate: {
      validator: (values) => Array.isArray(values) && values.length >= min &&
        values.length <= max && values.every((value) => value != null),
      message: `Expected between ${min} and ${max} entries.`,
    },
  };
}

export function imagePath() {
  return {
    ...text(2048),
    validate: {
      validator: (value) => /^\/(?!\/)[^\\\s]+$/.test(value) || /^https:\/\/[^\s\\]+$/.test(value),
      message: "Expected a local image path or HTTPS URL.",
    },
  };
}

/** An image in the media library, or a file that ships with the website. */
export function photo() {
  return new Schema({
    asset: reference("MediaAsset", false),
    url: imagePath(),
    alt: text(200, false),
  }, embeddedOptions);
}

export function allergenCodes() {
  const list = boundedArray({ type: String, enum: allergens }, 0, allergens.length);
  const bounded = list.validate.validator;
  list.validate = {
    validator: (values) => bounded(values) && new Set(values).size === values.length,
    message: "List each allergen once.",
  };
  return list;
}

export function nutritionFacts() {
  return new Schema(Object.fromEntries(nutrients.map((name) => [name, {
    type: Number, min: 0, max: 100_000, validate: { validator: Number.isFinite, message: "Expected a finite amount." },
  }])), embeddedOptions);
}
