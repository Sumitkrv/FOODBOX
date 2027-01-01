import { z } from "zod";
import { orderEvents, paymentStatuses, storedStatuses } from "../models/order-status.js";
import { roles } from "../models/user.js";
import { allergens, catalogStatuses, cuisines, dietaryTags, dietTypes, difficulties, nutrients } from "../utils/catalog-fields.js";
import { cartIssues, couponPhases, couponProblems, lineStates, mergeProblems, mergeResults } from "../utils/cart-fields.js";
import { addressLabels, checkoutEndings, checkoutStates, dateAvailabilities, recordStates, serviceStates, slotAvailabilities, taxModes, weekdays } from "../utils/delivery-fields.js";
import { attemptStatuses, paymentExceptions, paymentInstruments, refundStatuses } from "../utils/payment-fields.js";
import {
  billingModes, cycleStatuses, frequencies, menuStatuses, planStatuses, pricingStrategies, subscriptionStatuses,
} from "../utils/subscription-fields.js";
import {
  agentAccountStatuses, agentAvailability, assignmentStatuses, custodyStates, declineReasons, failureReasons, handoverStatuses, vehicleTypes,
} from "../utils/delivery-agent-fields.js";
import { alertStates, alertTypes, availabilityStates, batchStatuses, expiryPolicies, movementTypes, reservationStates, stockLevels, wasteReasons } from "../utils/stock-fields.js";
import { baseUnits, units } from "../utils/units.js";
import { productSorts } from "../validators/catalog.js";

// Public response shapes, kept apart from the database models. The integration test
// parses real responses with these strict schemas, so an unexpected field fails it.
const id = z.string().regex(/^[a-f0-9]{24}$/);
const date = z.iso.datetime();
const minor = z.number().int().nonnegative().describe("Amount in paise");
const count = z.number().int().nonnegative();
const currency = z.literal("INR");
const status = z.enum(catalogStatuses);
const fulfillment = z.enum(storedStatuses);

const picture = { image: z.string().optional(), imageAlt: z.string().optional() };
const Nutrition = z.strictObject(Object.fromEntries(nutrients.map((name) => [name, z.number().nonnegative().optional()])))
  .describe("Only known values are present. A missing one is unknown, not zero.");
const Allergens = z.strictObject({
  codes: z.array(z.enum(allergens)), reviewed: z.boolean().describe("False means that the list may be incomplete."), crossContactNote: z.string().optional(),
});
export const Category = z.strictObject({
  slug: z.string(), name: z.string(), description: z.string().optional(), icon: z.string().optional(), ...picture, featured: z.boolean(),
});

const stockState = z.enum(availabilityStates).describe("Worked out from the ingredient stock. UNKNOWN is not the same as sold out");
const Variant = z.strictObject({
  id: z.string(), label: z.string(), servings: count, priceMinor: minor, compareAtMinor: minor.optional(), available: z.boolean(),
  availability: stockState,
});
export const Product = z.strictObject({
  id, slug: z.string(), name: z.string(), shortDescription: z.string(), ...picture, category: z.string().optional(), categoryName: z.string().optional(),
  categories: z.array(z.strictObject({ slug: z.string(), name: z.string() })), cookTimeMinutes: count, spiceLevel: z.number().int().min(1).max(5),
  difficulty: z.enum(difficulties).optional(), dietType: z.enum(dietTypes), dietaryTags: z.array(z.enum(dietaryTags)), featured: z.boolean(), currency,
  offer: Variant.describe("The cheapest serving size that matches the filters, preferring one that can be ordered"),
  priceRange: z.strictObject({ minMinor: minor, maxMinor: minor }), available: z.boolean(), availability: stockState,
  rating: z.strictObject({ average: z.number().nullable(), count }), variants: z.array(Variant), matching: z.array(z.string()).describe("Variants that match the filters"),
});
export const RelatedProduct = Product.extend({ reason: z.string() });
const Portion = z.strictObject({
  name: z.string(), amount: z.number().positive(), unit: z.enum(baseUnits), note: z.string().optional(),
  exactAmount: z.number().positive().optional().describe("What the recipe needs, when whole pieces or packs were rounded up"),
  fixed: z.literal(true).optional().describe("The same amount for every serving size"),
});
export const ProductDetail = Product.extend({
  description: z.string(), photos: z.array(z.strictObject({ url: z.string(), alt: z.string() })),
  variants: z.array(Variant.extend({ ingredients: z.array(Portion), nutrition: Nutrition.nullable().describe("For the whole kit") })),
  recipe: z.strictObject({
    name: z.string(), description: z.string().optional(), servings: count, revision: count, prepMinutes: count.optional(), cookMinutes: count, equipment: z.array(z.string()),
    steps: z.array(z.strictObject({ text: z.string(), minutes: count.optional(), note: z.string().optional(), ...picture })),
  }).nullable(),
  nutritionPerServing: Nutrition.nullable(), allergens: Allergens, storageInstructions: z.string().optional(), shelfLifeDays: count.optional(),
  addOns: z.array(z.strictObject({
    id: z.string(), name: z.string(), description: z.string().optional(), ...picture, priceMinor: minor, minQuantity: count, maxQuantity: count,
    variants: z.array(z.string()), nutrition: Nutrition.nullable().describe("For one unit"), allergens: Allergens,
  })),
  revision: z.string().describe("Changes when a price, serving size, extra, or the recipe changes"),
});
export const ProductPreview = ProductDetail.extend({
  status, cookTimeMinutes: count.optional(), spiceLevel: count.optional(), offer: Variant.nullable(), priceRange: z.strictObject({ minMinor: minor, maxMinor: minor }).nullable(),
});
const Option = z.strictObject({ value: z.union([z.string(), count]), label: z.string().optional(), count });
export const CatalogueMeta = z.strictObject({
  page: count, limit: count, total: count, totalPages: count, hasNext: z.boolean(), hasPrevious: z.boolean(), sort: z.enum(productSorts),
  filters: z.record(z.string(), z.any()).describe("The filters as the API understood them"),
  corrections: z.array(z.strictObject({ from: z.string(), to: z.string() })).describe("Words without results that were replaced by a close one"),
  facets: z.strictObject({
    categories: z.array(Option), diets: z.array(Option), preferences: z.array(Option), spice: z.array(Option), difficulties: z.array(Option), servings: z.array(Option),
    price: z.strictObject({ minMinor: minor, maxMinor: minor }).nullable(), allergens: z.strictObject({ reviewed: count, options: z.array(Option) }),
  }).describe("How many products each choice gives together with the other filters"),
});
export const Suggestions = z.strictObject({
  products: z.array(z.strictObject({ slug: z.string(), name: z.string(), ...picture })), categories: z.array(z.strictObject({ slug: z.string(), name: z.string() })),
});
export const Collection = z.strictObject({ id: z.string(), name: z.string(), rule: z.string(), filters: z.record(z.string(), z.any()), count });
const stockReason = { reason: z.enum(["VARIANT", "ADD_ONS", "QUANTITY", "NOT_CONFIRMED"]).optional().describe("What to change"), message: z.string().optional() };
export const Availability = z.strictObject({
  product: z.strictObject({ slug: z.string(), revision: z.string() }), variantId: z.string(), quantity: count, state: stockState, ...stockReason, checkedAt: date,
});
export const ProductQuote = z.strictObject({
  product: z.strictObject({ id, slug: z.string(), name: z.string(), revision: z.string() }), variant: Variant, quantity: count, totalServings: count,
  addOns: z.array(z.strictObject({ id: z.string(), name: z.string(), quantity: count.describe("Per kit"), unitAmountMinor: minor, amountMinor: minor })),
  currency, baseMinor: minor, addOnsMinor: minor, kitMinor: minor.describe("One kit with its extras"), subtotalMinor: minor.describe("All kits, before discounts, tax, and delivery"),
  ingredients: z.array(Portion), nutrition: z.strictObject({ perServing: Nutrition.nullable(), perKit: Nutrition.nullable(), withExtras: Nutrition.nullable(), incomplete: z.array(z.enum(nutrients)) }),
  availability: z.strictObject({ state: stockState, ...stockReason, checkedAt: date }), canOrder: z.boolean(), maxQuantity: count.describe("Kits that can be ordered at once, at most 25"), warnings: z.array(z.strictObject({ code: z.string(), message: z.string() })), quotedAt: date,
});
export const Review = z.strictObject({
  _id: id, rating: z.number().int().min(1).max(5), title: z.string().optional(), body: z.string(), createdAt: date,
});
export const Plan = z.strictObject({
  id, code: z.string(), version: count, name: z.string(), description: z.string(), mealsPerBox: count, servingsPerMeal: count,
  intervalWeeks: count, selectionCutoffHours: count, priceMinor: minor, currency,
});
export const User = z.strictObject({
  id, name: z.string(), email: z.email(), phone: z.string().nullable(), phoneVerified: z.boolean(), imageUrl: z.string().nullable(),
  emailVerified: z.boolean(), createdAt: date.nullable(), role: z.enum(Object.values(roles)), signInMethods: z.array(z.enum(["password", "google"])),
});
export const Message = z.strictObject({ message: z.string() });

export const Pricing = z.strictObject({
  currency, subtotalMinor: minor, discountMinor: minor, deliveryMinor: minor, taxMinor: minor, totalMinor: minor,
  couponCode: z.string().optional(),
  taxMode: z.enum(taxModes).optional().describe("inclusive: the prices contain the tax and `taxMinor` is zero. Missing on older orders"), includedTaxMinor: minor.optional().describe("The tax inside the total, when its rates are set"),
});
const PricedAddOn = z.strictObject({ code: z.string(), name: z.string(), unitAmountMinor: minor, quantity: count.optional().describe("Per kit. Missing on older orders, which means one") });
const LineIssue = z.strictObject({ code: z.enum(lineStates).exclude(["VALID"]), message: z.string() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const BoxProblem = z.strictObject({ code: z.string(), message: z.string(), productId: z.string().optional() });
const BoxMeal = z.strictObject({
  productId: id, name: z.string(), image: z.string().optional(), sku: z.string().optional(), label: z.string().optional(), quantity: count,
  premiumMinor: minor.describe("The surcharge for one kit of this meal"), addOns: z.array(PricedAddOn),
});
const CartBox = z.strictObject({
  id: z.string(), planId: id, planName: z.string(), menuId: id,
  week: z.strictObject({ title: z.string(), startDate: day, endDate: day, selectionDeadline: date }).optional(),
  servings: count, meals: z.array(BoxMeal), totalMinor: minor.nullable().describe("Null while the box cannot be priced"),
  surchargeMinor: minor.optional(), addOnsMinor: minor.optional(), discountMinor: minor,
  issues: z.array(z.strictObject({ code: z.string(), message: z.string() })),
});
const cartContents = {
  boxes: z.array(CartBox).optional().describe("Meal boxes. Their meals are not repeated in `items`"),
  items: z.array(z.strictObject({
    id: z.string().describe("The line ID, or the `ref` that a browser sent"),
    kit: z.strictObject({ id, slug: z.string().optional(), name: z.string(), image: z.string().optional() }).describe("Only a published product has more than its saved name"),
    sku: z.string(), label: z.string().optional(), servings: count.optional(), quantity: count, addOns: z.array(PricedAddOn),
    missingAddOns: z.array(z.strictObject({ code: z.string(), quantity: count })).describe("Chosen extras that are not offered now"),
    baseUnitAmountMinor: minor.nullable(), unitAmountMinor: minor.nullable().describe("One kit with its extras. Null while the choice is not possible"), lineAmountMinor: minor.nullable(),
    previousUnitAmountMinor: minor.optional().describe("Present when the price changed since the customer agreed to it"),
    discountMinor: minor.describe("The share of the coupon that belongs to this line"), maxQuantity: count.describe("Kits that can be prepared now next to the other lines, at most 25"),
    revision: z.string().nullable().describe("Stands for the size, food, and allergens. Send it back in `accept`"), state: z.enum(lineStates), issues: z.array(LineIssue),
  })),
  pricing: z.strictObject({ currency, subtotalMinor: minor.describe("Lines with a valid price only"), discountMinor: minor, totalMinor: minor }).describe("Meal kits only. Delivery and taxes are worked out at the checkout"),
  coupon: z.strictObject({ code: z.string().optional(), applied: z.boolean(), reason: z.enum(couponProblems).optional(), message: z.string().optional() }).nullable(),
  issues: z.array(z.strictObject({ code: z.enum(cartIssues), message: z.string() })), canCheckout: z.boolean(), checkedAt: date,
};
export const Cart = z.strictObject({
  version: count.describe("Send it with every change"), ...cartContents, checkout: z.strictObject({ id, expiresAt: date }).nullable().describe("The open checkout of this cart. Changing the cart ends it"),
});
export const CartPreview = z.strictObject(cartContents);
export const CartMerge = z.strictObject({
  results: z.array(z.strictObject({
    ref: z.string(), result: z.enum(mergeResults).describe("`changed` is in the cart but needs a review, and `rejected` is not in the cart"),
    code: z.enum(mergeProblems).optional(), message: z.string().optional(), quantity: count,
  })),
  replayed: z.boolean().describe("True when this key was used before, so nothing was added now"), cart: Cart,
});
const PostalAddress = z.strictObject({
  recipientName: z.string(), phone: z.string(), building: z.string().optional().describe("Missing on older addresses"), line1: z.string(), line2: z.string().optional(),
  locality: z.string().optional(), landmark: z.string().optional(), city: z.string(), state: z.string(),
  postalCode: z.string(), countryCode: z.literal("IN"), deliveryInstructions: z.string().optional(),
});
export const Address = PostalAddress.extend({
  id, label: z.enum(addressLabels).optional(), labelName: z.string().optional(), isDefault: z.boolean(), version: count, createdAt: date, updatedAt: date,
});
export const WishlistItem = z.strictObject({
  id, name: z.string(), savedAt: date, onMenu: z.boolean(), slug: z.string().optional(), image: z.string().optional(), priceMinor: minor.optional(), available: z.boolean(),
  variants: z.array(Variant),
  selection: z.strictObject({
    available: z.boolean(), variantId: z.string().optional(), label: z.string().optional(), addOns: z.array(z.strictObject({ addOnId: z.string(), name: z.string(), quantity: count })).optional(),
  }).nullable().describe("The choice that was saved from the cart"),
});
export const WishedProducts = z.strictObject({ productIds: z.array(id) });

export const Serviceability = z.strictObject({
  pincode: z.string(), status: z.enum(serviceStates), message: z.string(), city: z.string().optional(), state: z.string().optional(),
  delivery: z.strictObject({
    feeMinor: minor, minimumSubtotalMinor: minor, freeFromMinor: minor.optional(),
  }).optional().describe("Both limits are compared with the meal kits before a coupon"),
  slotsAvailable: z.boolean(), firstDate: day.optional(), checkedAt: date,
});
const Slot = z.strictObject({ id, date: day, startsAt: date, endsAt: date, closesAt: date.describe("Bookings end at this moment"), label: z.string(), surchargeMinor: minor });
export const DeliveryOptions = z.strictObject({
  pincode: z.string(), status: z.enum(serviceStates), message: z.string().optional(), timeZone: z.string(), checkedAt: date,
  dates: z.array(z.strictObject({ date: day, state: z.enum(dateAvailabilities) })), date: day.optional(), slots: z.array(Slot.extend({ state: z.enum(slotAvailabilities) })).optional(),
});
const paymentMethods = z.array(z.strictObject({ id: z.enum(["online", "cod"]), label: z.string() }));
const OrderItem = z.strictObject({
  _id: id.optional(), mealKit: id, slug: z.string(), name: z.string(), configurationSku: z.string(), configurationLabel: z.string().optional(), recipeVersion: count,
  servings: count, quantity: count, baseUnitAmountMinor: minor, addOns: z.array(PricedAddOn), lineAmountMinor: minor.describe("Before the discount and added tax"),
  image: z.string().optional().describe("As it was when accepted. The file may be gone later"),
  discountMinor: minor.optional().describe("This line's part of the discount. Missing on older records"), taxMinor: minor.optional().describe("Tax added to this line"), totalMinor: minor.optional(),
  box: z.strictObject({ ref: z.string(), planName: z.string() }).optional().describe("Present when the line is a meal of a box"),
});
const revision = z.string().regex(/^[a-f0-9]{16}$/);
export const CheckoutQuote = z.strictObject({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).describe("Send it back to say what was accepted"), generatedAt: date, items: z.array(OrderItem), pricing: Pricing,
  charge: z.strictObject({ feeMinor: minor, surchargeMinor: minor, free: z.boolean() }).describe("What the delivery amount consists of"),
  address: PostalAddress.extend({ id }), slot: Slot, holdSeconds: count,
  revisions: z.strictObject({
    cart: count, address: count, products: z.array(z.strictObject({ productId: id, revision })), coupon: count.optional(), zone: count, slot: count, pricing: revision,
  }).describe("Which version of each record the amounts come from"),
  paymentMethods: paymentMethods.describe("Empty when the shop accepts no way to pay yet"),
});
export const CheckoutSession = z.strictObject({
  id, status: z.enum(checkoutStates), reason: z.strictObject({ code: z.enum(Object.keys(checkoutEndings)), message: z.string() }).optional(),
  expiresAt: date, serverTime: date.describe("Work the remaining time out from this and `expiresAt`, not from the clock of the device"),
  items: z.array(OrderItem), pricing: Pricing, address: PostalAddress.extend({ id }), cartVersion: count.optional().describe("Missing on the checkout of a subscription delivery"),
  subscription: z.strictObject({ id, cycleId: id }).optional().describe("Present on the checkout of a subscription delivery"),
  delivery: z.strictObject({ slotId: id, date: day, startsAt: date, endsAt: date, label: z.string() }),
  paymentMethods: paymentMethods.optional(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional().describe("Only while held. Send it with the order"), orderNumber: z.string().optional(), createdAt: date, endedAt: date.optional(),
  payment: z.strictObject({ orderNumber: z.string(), status: z.enum(paymentStatuses) }).optional().describe("Present once an online payment was started"),
});
export const CurrentCheckout = CheckoutSession.nullable();
const Delivery = z.strictObject({ slot: id, label: z.string(), startsAt: date, endsAt: date, date: day.optional() });
export const OrderConfirmation = z.strictObject({
  orderNumber: z.string(), status: fulfillment, paymentMethod: z.literal("cod"), paymentStatus: z.enum(paymentStatuses).nullable(),
  delivery: Delivery, pricing: Pricing,
});
const paymentFields = {
  status: z.enum(paymentStatuses), method: z.enum(["online", "upi", "card", "cod", "mandate"]), amountMinor: minor,
  capturedMinor: minor.describe("Verified online, or cash received"), refundedMinor: minor, refundPendingMinor: minor, refundDueMinor: minor.describe("Still owed to the customer"), capturedAt: date.optional(),
};
const Payment = z.strictObject(paymentFields);
const OrderBase = z.strictObject({
  _id: id, orderNumber: z.string(), status: fulfillment, items: z.array(OrderItem), pricing: Pricing, createdAt: date,
  confirmedAt: date.optional(), deliveredAt: date.optional(), cancelledAt: date.optional(), delivery: Delivery.optional(), paymentMethod: z.enum(["cod", "online"]).optional(), payment: Payment.nullable(),
});
export const Order = OrderBase.extend({ canCancel: z.boolean() });
const Event = z.strictObject({ status: fulfillment, at: date, reason: z.string().optional() });
export const OrderDetail = OrderBase.extend({
  address: PostalAddress, history: z.array(Event), version: count, canCancel: z.boolean(), paymentDueAt: date.optional(),
  cancelBefore: date.optional().describe("Until when the customer can cancel"),
  cancellation: z.strictObject({ by: z.enum(["customer", "admin", "system"]), reason: z.string().optional() }).optional(),
});
export const Tracking = z.strictObject({
  orderNumber: z.string(), status: fulfillment, history: z.array(Event), delivery: Delivery.optional(), paymentDueAt: date.optional(),
});
export const Reorder = z.strictObject({
  added: count, replayed: z.boolean().describe("True when this key was used before: nothing was added again"),
  items: z.array(z.strictObject({
    name: z.string(), requested: count, added: count, code: z.enum(mergeProblems).optional(), message: z.string().optional(),
    previousUnitMinor: minor.describe("Per kit, in the earlier order"), unitMinor: minor.optional().describe("Per kit now"), priceChanged: z.boolean(), recipeChanged: z.boolean(),
  })), cart: Cart,
});
const Customer = z.strictObject({ _id: id, name: z.string(), email: z.email() }).nullable();
const StaffDelivery = Delivery.extend({ zoneName: z.string().optional() });
const StaffItem = OrderItem.extend({ recipe: id.optional() });
const orderActions = z.array(z.enum(["confirm", "prepare", "issue", "pack", "dispatch", "deliver", "fail-delivery", "report-exception", "resume", "reallocate", "cancel", "collect-cash"]));
export const AdminOrder = OrderBase.extend({ items: z.array(StaffItem), delivery: StaffDelivery.optional(), customer: Customer, actions: orderActions });
const stamps = { createdAt: date, updatedAt: date };
const Photo = z.strictObject({ assetId: id.optional(), url: z.string(), alt: z.string().optional() });
const recordFields = { id, slug: z.string(), name: z.string(), version: count, ...stamps, usedByCount: count,
  usedBy: z.array(z.strictObject({ type: z.enum(["product", "recipe", "add-on"]), id, name: z.string(), active: z.boolean() })).optional().describe("Only when one record is read") };
const archivable = z.enum(["active", "archived"]);
const allergenList = { allergenCodes: z.array(z.enum(allergens)), allergensReviewed: z.boolean() };
export const AdminCategory = z.strictObject({
  ...recordFields, description: z.string().optional(), icon: z.string().optional(), photo: Photo.optional(), sortOrder: count, featured: z.boolean(),
  state: z.enum(["active", "inactive", "archived"]),
});
export const AdminIngredient = z.strictObject({
  ...recordFields, description: z.string().optional(), baseUnit: z.enum(baseUnits), displayUnit: z.enum(Object.keys(units)), photo: Photo.optional(), ...allergenList,
  storageInstructions: z.string().optional(), handlingRequirements: z.string().optional(), sourceNote: z.string().optional(), state: archivable,
  expiryPolicy: z.enum(expiryPolicies), expiryWarningDays: count.optional(), lowStock: z.number().optional(), reorder: z.number().optional(),
});
export const AdminSupplier = z.strictObject({
  ...recordFields, contactName: z.string().optional(), email: z.email().optional(), phone: z.string().optional(), address: z.string().optional(),
  registrationReference: z.string().optional(), notes: z.string().optional(), ingredients: z.array(z.strictObject({ id, name: z.string() })), state: archivable,
});
const AdminLine = z.strictObject({
  ingredientId: id, name: z.string(), amount: z.number().positive(), unit: z.enum(baseUnits), note: z.string().optional(), scaling: z.enum(["linear", "fixed"]).optional(),
});
export const AdminRecipe = z.strictObject({
  ...recordFields, description: z.string().optional(), servings: count, ingredients: z.array(AdminLine),
  steps: z.array(z.strictObject({ text: z.string(), photo: Photo.optional(), minutes: count.optional(), note: z.string().optional() })),
  equipment: z.array(z.string()), prepMinutes: count.optional(), cookMinutes: count, difficulty: z.enum(difficulties).optional(), cuisine: z.enum(cuisines).optional(), spiceLevel: count,
  dietType: z.enum(dietTypes), dietaryTags: z.array(z.enum(dietaryTags)), nutrition: Nutrition, ...allergenList, crossContactNote: z.string().optional(),
  storageInstructions: z.string().optional(), shelfLifeDays: count.optional(), revision: count, state: archivable,
});
export const AdminAddOn = z.strictObject({
  ...recordFields, description: z.string().optional(), photo: Photo.optional(), priceMinor: minor, minQuantity: count, maxPerKit: count,
  ingredients: z.array(AdminLine), nutrition: Nutrition, ...allergenList, state: archivable,
});
export const AdminProductRow = z.strictObject({
  id, slug: z.string(), name: z.string(), image: z.string().optional(), status, categories: z.array(z.strictObject({ id, slug: z.string(), name: z.string(), active: z.boolean() })),
  priceRange: z.strictObject({ minMinor: minor, maxMinor: minor }).nullable(),
  variants: z.array(z.strictObject({ id: z.string(), label: z.string(), servings: count, priceMinor: minor, compareAtMinor: minor.optional(), enabled: z.boolean(), availability: stockState })),
  featured: z.boolean(), sortOrder: count, version: count, updatedAt: date, publishedAt: date.optional(),
});
export const AdminProduct = AdminProductRow.extend({
  shortDescription: z.string().optional(), description: z.string().optional(), photos: z.array(Photo),
  recipe: z.strictObject({
    id, name: z.string(), active: z.boolean(), revision: count, servings: count, prepMinutes: count.optional(), cookMinutes: count, difficulty: z.enum(difficulties).optional(),
    spiceLevel: count, dietType: z.enum(dietTypes), dietaryTags: z.array(z.enum(dietaryTags)), allergens: Allergens, nutrition: Nutrition,
    storageInstructions: z.string().optional(), shelfLifeDays: count.optional(), ingredientCount: count, stepCount: count,
  }).nullable(),
  addOns: z.array(z.strictObject({
    addOnId: id, name: z.string(), active: z.boolean(), priceMinor: minor, maxPerKit: count, maxQuantity: count.optional(), variants: z.array(z.string()),
  })),
  revision: count, createdBy: z.string().nullable(), updatedBy: z.string().nullable(), createdAt: date,
  checklist: z.array(z.strictObject({ key: z.string(), section: z.string(), label: z.string(), ok: z.boolean(), required: z.boolean(), message: z.string().optional() })),
});
export const MediaSettings = z.strictObject({ uploads: z.boolean(), provider: z.string().nullable(), maxBytes: count, types: z.array(z.string()) });
export const Media = z.strictObject({
  id, url: z.string(), width: count, height: count, format: z.literal("webp"), bytes: count, alt: z.string().optional(), originalName: z.string().optional(), createdAt: date,
});
export const AdminDeliveryZone = z.strictObject({
  id, name: z.string(), state: z.enum(recordStates), postalCodes: z.array(z.string()), city: z.string().optional(), stateName: z.string().optional(), baseFeeMinor: minor, minimumSubtotalMinor: minor,
  freeDeliveryFromMinor: minor.optional(), leadTimeMinutes: count, deliveryDays: z.array(z.enum(weekdays)), closedDates: z.array(day), paused: z.boolean(), pauseNote: z.string().optional(), codAvailable: z.boolean(),
  upcomingSlots: count, openCheckouts: count, version: count, ...stamps,
});
const time = z.string().regex(/^\d{2}:\d{2}$/);
export const AdminDeliverySlot = z.strictObject({
  id, zone: z.strictObject({ id, name: z.string(), state: z.enum(recordStates), paused: z.boolean() }).nullable(), date: day, startTime: time, endTime: time, startsAt: date, endsAt: date, cutoffAt: date,
  capacity: count.describe("In orders"), held: count, committed: count, available: count, surchargeMinor: minor, state: z.enum(recordStates),
  phase: z.enum(["open", "full", "closed", "past", "inactive", "archived"]), version: count, ...stamps,
});
export const GeneratedSlots = z.strictObject({ created: count, existing: count.describe("Already there and unchanged"), skipped: count.describe("Bookings would already be closed") });
const CouponScope = z.array(z.strictObject({ id, name: z.string() }));
export const AdminCoupon = z.strictObject({
  id, code: z.string(), description: z.string().optional(), state: z.enum(["active", "inactive", "archived"]), phase: z.enum(couponPhases),
  discountType: z.enum(["fixed", "percentage"]), amountMinor: minor.optional(), discountBasisPoints: count.optional().describe("1000 is 10 percent"), maxDiscountMinor: minor.optional(),
  minimumSubtotalMinor: minor.describe("Compared with the eligible lines only"), products: CouponScope, categories: CouponScope,
  startsAt: date, expiresAt: date, totalLimit: count.optional(), perCustomerLimit: count.optional(), firstOrderOnly: z.boolean(),
  usage: z.strictObject({ used: count, held: count, discountMinor: minor }).describe("Counted from orders, without cancelled ones"),
  version: count, createdBy: z.string().optional(), updatedBy: z.string().optional(), ...stamps,
});
export const CouponRulePreview = z.strictObject({ sampleMinor: minor, minimumReached: z.boolean(), discountMinor: minor, totalMinor: minor });
export const AdminReview = z.strictObject({
  _id: id, mealKit: z.strictObject({ _id: id, name: z.string(), slug: z.string() }).nullable(), rating: count,
  title: z.string().optional(), body: z.string(), status: z.enum(["pending", "published", "rejected", "hidden", "withdrawn"]),
  moderationReason: z.string().optional(), reportCount: count.optional(), helpfulCount: count.optional(),
  reply: z.strictObject({ text: z.string(), actor: id, repliedAt: date }).optional(), publishedAt: date.optional(), createdAt: date,
});
export const AdminOverview = z.strictObject({ customers: count, orders: count, activeSubscriptions: count });

const unit = z.enum(baseUnits);
const stock = z.number().nonnegative();
const change = z.number();
const Named = z.strictObject({ id, name: z.string() });
const BatchName = z.strictObject({ id, reference: z.string() });
const block = z.enum(["QUARANTINED", "RECALLED", "ARCHIVED", "EXPIRED", "EXPIRY_UNKNOWN"]).nullable();
export const IngredientStock = z.strictObject({
  id, name: z.string(), slug: z.string(), unit, displayUnit: z.enum(Object.keys(units)), onHand: stock, reserved: stock, available: stock.describe("Usable and not reserved"), batches: count,
  level: z.enum(stockLevels), lowStock: stock.nullable(), reorder: stock.nullable(), expiryPolicy: z.enum(expiryPolicies), expiryWarningDays: count.nullable(),
});
export const StockBatch = z.strictObject({
  id, reference: z.string(), ingredient: Named, supplier: Named.nullable(), lotNumber: z.string().optional(), receiptReference: z.string().optional(), storageLocation: z.string().optional(), note: z.string().optional(),
  statusReason: z.string().optional(), statusChangedAt: date.optional(), manufacturedOn: day.optional(), expiresOn: day.optional().describe("The date on the package"), expiresAt: date.optional().describe("The first moment after that date in India"),
  unit, received: stock, onHand: stock, reserved: stock, available: stock, costMinor: minor.nullable().describe("For the whole received quantity. Null means unknown"), valueMinor: minor.nullable(), receivedAt: date,
  expiry: z.enum(["OK", "SOON", "EXPIRED", "NOT_EXPIRING", "UNKNOWN"]), status: z.enum(batchStatuses), blockedBy: block.describe("Why the batch cannot be used"), version: count, ...stamps,
});
export const StockBatchDetail = StockBatch.extend({
  createdBy: z.string().nullable(), updatedBy: z.string().nullable(),
  affected: z.array(z.strictObject({ id, state: z.enum(reservationStates), orderNumber: z.string().optional(), createdAt: date, expiresAt: date, quantity: stock })).describe("Newest 50 open reservations"),
  reservationCounts: z.partialRecord(z.enum(reservationStates), count),
});
export const StockMovement = z.strictObject({
  id, type: z.enum(movementTypes), ingredient: Named, batch: BatchName, unit, onHandChange: change, reservedChange: change, onHandBefore: stock, onHandAfter: stock, reservedBefore: stock, reservedAfter: stock,
  reservationId: id.optional(), reason: z.string().optional(), wasteReason: z.enum(wasteReasons).optional(), wasteCostMinor: minor.optional(), service: z.string().optional(), operationId: z.string(), actor: Named.nullable(), createdAt: date,
});
export const StockReservation = z.strictObject({
  id, state: z.enum(reservationStates), service: z.string(), owner: z.string().optional(), orderNumber: z.string().optional(), reason: z.string().optional(),
  neededUntil: date.optional(), committedAt: date.optional(), releasedAt: date.optional(), consumedAt: date.optional(),
  lines: z.array(z.strictObject({ slug: z.string(), sku: z.string(), servings: count, quantity: count, addOns: z.array(z.strictObject({ code: z.string(), quantity: count })), recipeRevision: count })),
  requirements: z.array(z.strictObject({ ingredient: Named, unit, quantity: stock })), allocations: z.array(z.strictObject({ batch: BatchName, ingredient: Named, unit, quantity: stock, blockedBy: block })),
  overdue: z.boolean(), needsAttention: z.boolean(), history: z.array(z.strictObject({ state: z.enum(reservationStates), at: date, actor: z.string().optional(), service: z.string().optional(), reason: z.string().optional() })),
  createdAt: date, expiresAt: date,
});
export const AdminOrderDetail = OrderDetail.omit({ cancelBefore: true }).extend({
  items: z.array(StaffItem), delivery: StaffDelivery.optional(),
  history: z.array(Event.extend({
    source: z.enum(["checkout", "customer", "admin", "system", "legacy"]), actor: id.optional(), event: z.enum(orderEvents).optional(), from: fulfillment.optional(), note: z.string().optional(),
  })),
  customer: Customer, payments: z.array(Payment), paymentId: id.optional(), actions: orderActions, stockState: z.enum(["reserved", "released", "consumed"]).optional(), issuedAt: date.optional(),
  exception: z.strictObject({ code: z.enum(["BATCH_BLOCKED", "OPERATIONAL"]), message: z.string(), from: fulfillment, at: date }).optional(),
  ingredients: StockReservation.optional().describe("The ingredients of the order and their batches"),
});
export const StockAlert = z.strictObject({
  id, type: z.enum(alertTypes), state: z.enum(alertStates), ingredient: Named, unit, quantity: stock, threshold: stock.nullable(),
  batch: BatchName.extend({ status: z.enum(batchStatuses), onHand: stock, reserved: stock, expiresOn: day.optional() }).nullable(),
  createdAt: date, checkedAt: date, acknowledgedAt: date.optional(), acknowledgedBy: z.string().optional(), resolvedAt: date.optional(),
});
const StockValue = z.strictObject({ knownMinor: minor, batches: count, withoutCost: count, complete: z.boolean() });
export const InventorySummary = z.strictObject({
  checkedAt: date, ingredients: z.strictObject({ tracked: count, low: count, reorder: count, out: count, withoutThreshold: count, withoutExpiryWarning: count }),
  batches: z.strictObject({ active: count, nearExpiry: count, expired: count, quarantined: count, recalled: count }),
  reservations: z.strictObject({ held: count, committed: count, needAttention: count }), openAlerts: count,
  waste: z.strictObject({ records: count, knownMinor: minor, withoutCost: count, last30Days: z.strictObject({ records: count, knownMinor: minor }) }),
  received: z.array(z.strictObject({ unit, quantity: stock, batches: count })), value: z.strictObject({ physical: StockValue, usable: StockValue, reserved: StockValue }),
});
const Finding = z.strictObject({ code: z.string(), batchId: id.optional(), reservationId: id.optional(), reference: z.string().optional(), message: z.string() });
export const StockCheck = z.strictObject({
  checkedAt: date, ok: z.boolean(), batches: count, movements: count, openReservations: count, errorCount: count, noticeCount: count, errors: z.array(Finding), notices: z.array(Finding),
});
export const Operator = Named;
export const Acknowledged = z.strictObject({ acknowledged: z.literal(true) });

export const Health = z.strictObject({ status: z.enum(["ok", "degraded"]), database: z.enum(["connected", "unavailable"]) });
export const Liveness = z.strictObject({ status: z.literal("alive") });
export const Readiness = z.strictObject({ status: z.literal("ready"), database: z.literal("connected") });
export const SignInOptions = z.strictObject({ google: z.boolean(), email: z.boolean() });
export const DeviceSession = z.strictObject({
  id, browser: z.string().nullable(), system: z.string().nullable(), method: z.enum(["password", "google"]),
  remember: z.boolean(), current: z.boolean(), createdAt: date, lastUsedAt: date, expiresAt: date,
});
export const RedirectTarget = z.strictObject({ url: z.url() });
export const Csrf = z.strictObject({ csrfToken: z.string() });
export const Session = z.strictObject({ user: User });
export const SignIn = Session.extend({ cartMerge: z.strictObject({ added: count, skipped: count }).optional() });
export const Saved = z.strictObject({ saved: z.boolean() });
export const Removed = z.strictObject({ removed: z.literal(true) });
export const ReviewStatus = z.strictObject({ id, status: z.enum(["pending", "published", "rejected"]) });

/* ---------- Payments ---------- */

export const PaymentLaunch = z.strictObject({
  provider: z.literal("razorpay"), mode: z.enum(["test", "live"]), keyId: z.string().describe("The public key ID. The secret never leaves the server"), providerOrderId: z.string(),
  orderNumber: z.string(), amountMinor: minor, currency, expiresAt: date, serverTime: date,
  customer: z.strictObject({ name: z.string(), email: z.string(), contact: z.string() }),
});
const DocumentKind = z.strictObject({ kind: z.enum(["payment_receipt", "order_summary"]), label: z.string() });
export const PaymentStatus = z.strictObject({
  ...paymentFields, orderNumber: z.string(), orderStatus: fulfillment, totalMinor: minor, outstandingMinor: minor, message: z.string(),
  instrument: z.enum(paymentInstruments).optional(), reference: z.string().optional().describe("The last characters of the gateway payment ID"),
  attempts: z.array(z.strictObject({ status: z.enum(attemptStatuses), instrument: z.enum(paymentInstruments).optional(), at: date })),
  refunds: z.array(z.strictObject({ amountMinor: minor, status: z.enum(refundStatuses), channel: z.enum(["gateway", "offline"]), at: date, processedAt: date.optional() })),
  canRetry: z.boolean(), retry: z.strictObject({ checkoutSessionId: id, fingerprint: z.string(), expiresAt: date }).optional(), document: DocumentKind.optional(),
});
const exception = z.strictObject({ code: z.enum(Object.keys(paymentExceptions)), message: z.string(), at: date });
const paymentRow = {
  ...paymentFields, id, orderNumber: z.string(), orderStatus: fulfillment, instrument: z.enum(paymentInstruments).optional(), providerOrderId: z.string().optional(),
  providerPaymentId: z.string().optional(), exception: exception.optional(), createdAt: date,
};
export const AdminPayment = z.strictObject(paymentRow);
export const PaymentRefund = z.strictObject({
  id, reference: z.string(), amountMinor: minor, status: z.enum(refundStatuses), channel: z.enum(["gateway", "offline"]), source: z.enum(["admin", "gateway"]), reason: z.string(),
  providerRefundId: z.string().optional(), offlineReference: z.string().optional(), failureCode: z.string().optional(), requestedBy: z.string().optional(), extraCharge: z.boolean().optional(),
  createdAt: date, processedAt: date.optional(),
});
export const AdminPaymentDetail = z.strictObject({
  ...paymentRow, mode: z.string().optional(), customer: Customer,
  attempts: z.array(z.strictObject({
    id, providerPaymentId: z.string(), status: z.enum(attemptStatuses), amountMinor: minor, at: date, instrument: z.enum(paymentInstruments).optional(),
    errorReason: z.string().optional(), capturedAt: date.optional(), extra: z.boolean().optional(), refundableMinor: minor.optional(),
  })),
  refunds: z.array(PaymentRefund),
  events: z.array(z.strictObject({ type: z.string(), from: z.string().optional(), to: z.string(), amountMinor: minor.optional(), source: z.string(), note: z.string().optional(), actor: z.string().optional(), at: date })),
  collection: z.strictObject({ amountMinor: minor, collectedBy: z.string(), collectedAt: date, reference: z.string().optional(), note: z.string().optional() }).optional(),
  check: z.strictObject({ status: z.enum(["due", "done", "exhausted"]), attempts: count, nextRunAt: date.optional(), lastError: z.string().optional() }).optional(),
  refundableMinor: minor, canReconcile: z.boolean(), canRefund: z.boolean(),
});
const Total = z.strictObject({ totalMinor: minor, count });
export const PaymentSummary = z.strictObject({
  online: Total.describe("Verified online payments"), cod: Total.describe("Cash received"), codOutstanding: Total, refundsProcessed: Total, refundsPending: Total,
  netCollectedMinor: z.number().int().describe("Online and cash, less processed refunds. Not a bank settlement"),
  pendingPayments: count, failedAttempts: count, needsAttention: count,
  success: z.strictObject({ paid: count, lapsed: count, ratePercent: z.number().min(0).max(100).nullable().describe("paid / (paid + lapsed) online orders") }),
});
export const WebhookReceipt = z.strictObject({ received: z.literal(true), duplicate: z.boolean() });

/* ---------- Weekly menus, box plans, and boxes ---------- */

const weekFields = {
  id, code: z.string(), version: count, title: z.string(), description: z.string().optional(), startDate: day, endDate: day, selectionDeadline: date,
  status: z.enum(["PUBLISHED", "CLOSED"]), current: z.boolean().describe("The week of today"),
  areaSpecific: z.boolean().describe("True for a menu of chosen delivery areas"), meals: count,
};
export const MenuWeek = z.strictObject(weekFields);
export const MenuMeal = z.strictObject({
  productId: id, slug: z.string(), name: z.string(), shortDescription: z.string(), ...picture, categories: z.array(z.strictObject({ slug: z.string(), name: z.string() })),
  cuisine: z.enum(cuisines).optional(), difficulty: z.enum(difficulties).optional(), cookTimeMinutes: count.optional(), prepMinutes: count.optional(),
  dietType: z.enum(dietTypes), dietaryTags: z.array(z.enum(dietaryTags)), nutritionPerServing: Nutrition.nullable(), allergens: Allergens,
  variants: z.array(z.strictObject({ id: z.string(), label: z.string(), servings: count, priceMinor: minor, available: z.boolean() })),
  addOns: ProductDetail.shape.addOns, premiumMinor: minor.describe("Added to the box price for each kit of this meal"),
  maxPerBox: count.describe("0 leaves the limit to the box plan"), availability: stockState,
});
export const MenuWeekDetail = z.strictObject({ ...weekFields, items: z.array(MenuMeal), serverTime: date });

const PlanPricing = z.strictObject({
  strategy: z.enum(pricingStrategies),
  fixed: z.array(z.strictObject({ meals: count, servings: count, priceMinor: minor })).optional(),
  perMeal: z.array(z.strictObject({ servings: count, priceMinor: minor })).optional(),
  baseMinor: minor.optional(), perServingMinor: minor.optional(),
});
const planFields = {
  id, code: z.string(), name: z.string(), description: z.string(), image: z.string().optional(), minMeals: count, maxMeals: count, servings: z.array(count),
  categories: z.array(id).describe("Empty allows every category"), diets: z.array(z.enum(dietTypes)), maxPerRecipe: count, allowAddOns: z.boolean(), addOnCodes: z.array(z.string()),
  pricing: PlanPricing, freeDelivery: z.boolean(), couponsAllowed: z.boolean(), zones: z.array(id).describe("Empty means every delivery area"),
  subscriptionEligible: z.boolean(), frequencies: z.array(z.enum(frequencies)), subscriptionDiscountBps: count.describe("1000 is 10 percent"), autoRenewEligible: z.boolean(),
};
export const BoxPlan = z.strictObject({ ...planFields, version: count.describe("The published version that is on sale") });

export const SubscriptionOptions = z.strictObject({
  enabled: z.boolean(), billingModes: z.array(z.enum(billingModes)),
  terms: z.strictObject({ version: z.string(), manual: z.array(z.string()), automatic: z.array(z.string()), cancellation: z.array(z.string()) }),
  chargeLeadDays: count.describe("Automatic payment is taken this many days before a delivery"),
});

const boxAmountFields = {
  currency, baseMinor: minor, savingMinor: minor.describe("The subscription saving, taken off the box price"), surchargeMinor: minor, addOnsMinor: minor, subtotalMinor: minor,
};
export const BoxQuote = z.strictObject({
  planId: id, planVersion: count, menuId: id, menuVersion: count, servings: count, purchase: z.enum(["once", "subscription"]),
  meals: z.array(BoxMeal.extend({ revision: z.string().nullable() })),
  pricing: z.strictObject({
    ...boxAmountFields, deliveryMinor: minor.optional(), taxMinor: minor.optional(), totalMinor: minor.optional(),
    taxMode: z.enum(taxModes).optional(), minimumMissingMinor: minor.optional(),
  }).optional().describe("Missing while the box cannot be priced. Delivery and tax are present only for a PIN code of a delivery area"),
  problems: z.array(BoxProblem), valid: z.boolean(), revision: z.string(), validUntil: date, generatedAt: date,
});

/* ---------- Subscriptions ---------- */

const Agreement = z.strictObject({
  currency, subtotalMinor: minor, savingMinor: minor, deliveryMinor: minor, taxMinor: minor, deliveryTaxMinor: minor, totalMinor: minor,
  taxMode: z.enum(taxModes), includedTaxMinor: minor.optional(), taxRevision: z.string(),
});
const amountsAre = z.enum(["fixed", "estimate"]).describe("fixed: what is charged automatically. estimate: delivery and tax are those of the day of payment");
export const SubscriptionQuote = z.strictObject({
  planId: id, planVersion: count, planName: z.string(), menuId: id, menuVersion: count, servings: count, frequency: z.enum(frequencies), billingMode: z.enum(billingModes),
  meals: z.array(BoxMeal), startDate: day, deliveryTime: z.string(), window: z.string(), selectionDeadline: date, nextDates: z.array(day),
  amounts: Agreement.optional(), amountsAre,
  automatic: z.strictObject({ firstChargeAt: date, totalCount: count, chargeLeadDays: count }).optional(),
  policyVersion: z.string(), terms: z.array(z.string()), problems: z.array(BoxProblem), valid: z.boolean(), revision: z.string().describe("Send it back when enrolling"),
});

const UsualMeal = z.strictObject({
  productId: id, quantity: count, name: z.string().optional(), addOns: z.array(z.strictObject({ addOnId: z.string(), quantity: count })),
});
const cycleFields = {
  id, date: day, status: z.enum(cycleStatuses), version: count, reason: z.strictObject({ code: z.string(), message: z.string() }).optional(),
  selectionDeadline: date.optional(), menuId: id.optional(), menuVersion: count.optional(), window: z.string().optional(),
  meals: z.array(UsualMeal), selection: z.enum(["CUSTOMER", "DEFAULT"]).optional(), pricing: Pricing.optional(), checkoutSessionId: id.optional(),
  order: z.strictObject({ orderNumber: z.string(), status: fulfillment, paymentStatus: z.enum(paymentStatuses).optional() }).optional(),
};
export const SubscriptionCycle = z.strictObject({ ...cycleFields, can: z.strictObject({ choose: z.boolean(), pay: z.boolean(), skip: z.boolean() }) });

const subscriptionFields = {
  id, reference: z.string(), status: z.enum(subscriptionStatuses), billingMode: z.enum(billingModes), version: count,
  planId: id, planName: z.string(), planVersion: count, frequency: z.enum(frequencies), servings: count, mealsPerBox: count,
  deliveryTime: z.string(), addressId: id, startDate: day, useDefaults: z.boolean(), amounts: Agreement, amountsAre,
  nextDelivery: z.strictObject({ date: day, status: z.enum(cycleStatuses) }).optional(),
  nextPayment: z.strictObject({ at: date, amountMinor: minor }).optional().describe("Only with automatic payment"),
  pending: z.strictObject({ type: z.enum(["PAUSE", "RESUME", "CANCEL"]), since: date }).optional().describe("Asked of the payment service and not yet seen to be done"),
  notice: z.strictObject({ code: z.string(), message: z.string(), at: date }).optional(),
  cancellation: z.strictObject({ source: z.enum(["customer", "admin", "gateway", "system"]), requestedAt: date, effectiveAt: date.optional() }).optional(),
  actions: z.strictObject({ pause: z.boolean(), resume: z.boolean(), cancel: z.boolean(), changePlan: z.boolean(), changeAddress: z.boolean(), authorize: z.boolean() }),
  createdAt: date,
};
export const SubscriptionSummary = z.strictObject(subscriptionFields);
const HistoryEntry = z.strictObject({ type: z.string(), source: z.enum(["customer", "admin", "system", "gateway"]), at: date, note: z.string().optional() });
export const Subscription = z.strictObject({
  ...subscriptionFields, meals: z.array(UsualMeal), cycles: z.array(SubscriptionCycle), history: z.array(HistoryEntry),
  authorization: z.strictObject({ provider: z.string(), mode: z.string(), keyId: z.string(), providerSubscriptionId: z.string() }).optional()
    .describe("What the hosted authorisation of Razorpay needs. Holds no secret"),
  paymentMethodUrl: z.url().optional(), setupPending: z.boolean().optional(),
});

/* ---------- Administration of menus, plans, and subscriptions ---------- */

export const AdminWeeklyMenu = z.strictObject({
  id, code: z.string(), title: z.string(), description: z.string(), startDate: day, endDate: day, selectionDeadline: date, zones: z.array(id), plans: z.array(id),
  entries: z.array(z.strictObject({ productId: id, skus: z.array(z.string()), premiumMinor: minor, maxPerBox: count, available: z.boolean() })),
  status: z.enum(menuStatuses), publishedVersion: count, publishedAt: date.optional(), unpublishedChanges: z.boolean(), ...stamps, version: count,
  products: z.array(z.strictObject({ id, name: z.string(), status, variants: z.array(z.strictObject({ sku: z.string(), label: z.string().optional(), servings: count })) })).optional()
    .describe("Only when one menu is read"),
});
export const AdminBoxPlan = z.strictObject({
  ...planFields, status: z.enum(planStatuses), publishedVersion: count, unpublishedChanges: z.boolean(), sortOrder: count, version: count, ...stamps,
});

const adminSubscriptionFields = {
  id, reference: z.string(), status: z.enum(subscriptionStatuses), billingMode: z.enum(billingModes), frequency: z.enum(frequencies), planName: z.string(), planVersion: count,
  servings: count, mealsPerBox: count, amountMinor: minor, customer: z.strictObject({ id, name: z.string().optional(), email: z.string().optional() }),
  nextDelivery: z.strictObject({ date: day, status: z.enum(cycleStatuses) }).optional(), notice: z.strictObject({ code: z.string(), message: z.string() }).optional(),
  pending: z.enum(["PAUSE", "RESUME", "CANCEL"]).optional(), createdAt: date,
};
export const AdminSubscriptionRow = z.strictObject(adminSubscriptionFields);
export const AdminSubscription = z.strictObject({
  ...adminSubscriptionFields, amounts: Agreement, startDate: day, deliveryTime: z.string(), version: count, cycles: z.array(z.strictObject(cycleFields)), history: z.array(HistoryEntry),
  consents: z.array(z.strictObject({ kind: z.enum(["ENROLL", "PLAN_CHANGE"]), policyVersion: z.string(), amountMinor: minor, billingMode: z.enum(billingModes), terms: z.array(z.string()), at: date })),
  orders: z.array(z.strictObject({ id, orderNumber: z.string(), status: fulfillment })),
  job: z.strictObject({ status: z.enum(["due", "done", "exhausted"]), attempts: count, nextRunAt: date, lastError: z.string().optional() }).optional(),
  gateway: z.strictObject({
    mode: z.string(), subscriptionId: z.string().optional(), status: z.string().optional(), chargeAt: date.optional(), paidCount: count.optional(), totalCount: count, lastError: z.string().optional(),
  }).optional(),
});

const milli = count.describe("Thousandths of the unit");
export const IngredientForecast = z.strictObject({
  from: day, to: day, zoneId: id.optional(), generatedAt: date,
  cycles: z.strictObject({ selected: count, estimatedFromDefaults: count, incompleteSelection: count, notCalculable: count }).describe("Planned subscription deliveries, by what is known about their meals"),
  ingredients: z.array(z.strictObject({
    ingredientId: id, name: z.string(), unit: z.enum(baseUnits), expectedMilli: milli, committedMilli: milli.describe("Set aside for confirmed orders"),
    reservedMilli: milli.describe("Held by open checkouts"), plannedMilli: milli.describe("Estimated for planned deliveries. Nothing is set aside yet"),
    onHandMilli: milli, availableMilli: milli.describe("Usable until the end of the range and not set aside"), shortfallMilli: milli,
    breakdown: z.array(z.strictObject({ date: day, week: day, zoneId: id.optional(), zoneName: z.string().optional(), milli })),
  })),
  truncated: z.boolean().describe("True when there were more records than the forecast reads"),
});

const rate = z.number().min(0).max(1).nullable().describe("Null without data");
const perFrequency = z.strictObject(Object.fromEntries(frequencies.map((name) => [name, count])));
export const SubscriptionFigures = z.strictObject({
  generatedAt: date, total: count, byStatus: z.strictObject(Object.fromEntries(subscriptionStatuses.map((name) => [name, count]))),
  byFrequency: perFrequency, byBillingMode: z.strictObject(Object.fromEntries(billingModes.map((name) => [name, count]))),
  upcomingConfirmedDeliveries: count, awaitingSelection: count, failedDeliveries: count,
  payments: z.strictObject({ successful: count, collectedMinor: minor.describe("Verified money of subscription orders, less refunds"), refundDueMinor: minor }),
  retentionRate: rate, cancellationRate: rate,
  estimatedMonthlyMinor: minor.nullable().describe("What active agreements would bring in an average month. Not collected money"),
});

/* ---------- Customer account portal (Phase 12) ---------- */

export const Dashboard = z.strictObject({
  generatedAt: date,
  profile: User,
  orders: z.strictObject({
    countingPolicy: z.string(),
    total: count,
    active: count,
    delivered: count,
    recent: z.array(z.strictObject({
      orderNumber: z.string(), status: fulfillment, paymentMethod: z.enum(["cod", "online"]), totalMinor: minor,
      createdAt: date, deliveryDate: day.optional(), deliveryLabel: z.string().optional(), fromSubscription: z.boolean(),
    })),
    upcomingDelivery: z.strictObject({ orderNumber: z.string(), status: fulfillment, date: day, label: z.string() }).optional(),
  }),
  subscriptions: z.strictObject({
    active: count,
    pendingRenewals: count,
    upcomingCycles: z.array(z.strictObject({
      id, subscriptionId: id, date: day, status: z.enum(cycleStatuses), deadline: date.optional(), totalMinor: minor.optional(),
    })),
    nextExpectedPayment: z.strictObject({ reference: z.string(), at: date, amountMinor: minor }).optional(),
  }),
  shopping: z.strictObject({
    wishlistCount: count,
    hasOpenCheckout: z.boolean(),
    openCheckout: z.strictObject({ id, expiresAt: date, totalMinor: minor }).optional(),
  }),
  payments: z.strictObject({
    pendingVerification: count,
    outstandingCodMinor: minor,
    pendingRefundMinor: minor,
    refundDueMinor: minor,
    exceptions: count,
    recentVerified: z.array(z.strictObject({
      orderNumber: z.string(), status: z.enum(paymentStatuses), method: z.enum(["cod", "online"]),
      capturedMinor: minor, refundedMinor: minor, at: date, reference: z.string().optional(),
    })),
  }),
  features: z.strictObject({
    subscriptionsEnabled: z.boolean(),
    dataExportEnabled: z.boolean(),
    accountClosureEnabled: z.boolean(),
    emailAvailable: z.boolean(),
    phoneVerificationAvailable: z.boolean(),
  }),
});

export const CustomerPayment = z.strictObject({
  orderNumber: z.string(), orderStatus: fulfillment, status: z.enum(paymentStatuses), method: z.enum(["cod", "online"]),
  amountMinor: minor, capturedMinor: minor, refundedMinor: minor, refundPendingMinor: minor, refundDueMinor: minor,
  outstandingMinor: minor, capturedAt: date.optional(), instrument: z.enum(paymentInstruments).optional(), reference: z.string().optional(),
  document: z.strictObject({ kind: z.enum(["payment_receipt", "order_summary"]), label: z.string() }).optional(),
  createdAt: date,
});

export const Preferences = z.strictObject({
  version: count, dietTypes: z.array(z.enum(dietTypes)), cuisines: z.array(z.enum(cuisines)), dietaryTags: z.array(z.enum(dietaryTags)),
  preferredServings: count.nullable(), preferredDeliveryTime: z.string().nullable(), updatedAt: date.nullable(),
});

export const CommunicationPreferences = z.strictObject({
  version: count, promotionalEmail: z.boolean(), marketingEmail: z.boolean(), subscriptionReminders: z.boolean(),
  promotionalUpdatedAt: date.nullable(), marketingUpdatedAt: date.nullable(), remindersUpdatedAt: date.nullable(),
});

export const Recommendations = z.strictObject({
  basedOnPreferences: z.boolean(),
  items: z.array(z.strictObject({
    id, slug: z.string(), name: z.string(), shortDescription: z.string(), image: z.string().optional(),
    dietType: z.enum(dietTypes), cuisine: z.enum(cuisines).optional(), priceMinor: minor, reasons: z.array(z.string()),
  })),
});

export const ReauthProof = z.strictObject({ verifiedAt: date, expiresAt: date });
export const EmailChangeAccepted = z.strictObject({ message: z.string(), expiresAt: date });
export const DataExport = z.strictObject({
  id, status: z.enum(["REQUESTED", "PROCESSING", "READY", "FAILED", "EXPIRED"]), sizeBytes: count,
  completedAt: date.optional(), expiresAt: date, createdAt: date,
});
export const ClosureRequest = z.strictObject({
  id, status: z.enum(["REQUESTED", "BLOCKED", "READY_FOR_REVIEW", "COMPLETED", "CANCELLED"]),
  reason: z.string().optional(), blockers: z.array(z.string()), confirmedAt: date, cancelledAt: date.optional(), createdAt: date,
}).nullable();

/* ---------- Delivery partner portal, dispatch & tracking (Phase 13) ---------- */

export const DeliveryAgent = z.strictObject({
  id, userId: id, agentReference: z.string(), displayName: z.string(), contactPhone: z.string().optional(),
  vehicleType: z.enum(vehicleTypes), zones: z.array(id), accountStatus: z.enum(agentAccountStatuses),
  availability: z.enum(agentAvailability), maxQueuedAssignments: count, activeWorkload: count, version: count, ...stamps,
});

export const AgentSelfProfile = z.strictObject({
  configured: z.boolean(),
  id: id.optional(), agentReference: z.string().optional(), displayName: z.string().optional(), contactPhone: z.string().nullable().optional(),
  vehicleType: z.enum(vehicleTypes).optional(), zones: z.array(id).optional(), accountStatus: z.enum(agentAccountStatuses).optional(),
  availability: z.enum(agentAvailability).optional(), maxQueuedAssignments: count.optional(), version: count.optional(),
  metrics: z.strictObject({
    activeWorkload: count, completedDeliveries: count, failedDeliveries: count, codCollectedCount: count, codCollectedMinor: minor,
  }),
});

export const DeliveryAssignment = z.strictObject({
  id, assignmentRef: z.string(), orderId: id, orderNumber: z.string(), agentId: id, agentName: z.string().optional(),
  generation: count, status: z.enum(assignmentStatuses), custodyState: z.enum(custodyStates),
  assignedAt: date, offerExpiresAt: date.optional(), acceptedAt: date.optional(), pickedUpAt: date.optional(),
  completedAt: date.optional(), failedAt: date.optional(), declineReason: z.enum(declineReasons).optional(),
  failureReason: z.enum(failureReasons).optional(), failureNote: z.string().optional(), handoffNote: z.string().optional(),
  revokedReason: z.string().optional(), version: count,
  orderStatus: fulfillment.optional(), paymentMethod: z.enum(["cod", "online"]).optional(),
  deliveryDate: day.optional(), deliveryLabel: z.string().optional(), zoneName: z.string().optional(), totalMinor: minor.optional(),
  address: z.strictObject({
    recipientName: z.string(), line1: z.string(), city: z.string(), postalCode: z.string(), deliveryInstructions: z.string().optional(),
  }).optional(),
  payment: z.strictObject({ status: z.enum(paymentStatuses), method: z.enum(["cod", "online"]), amountMinor: minor, capturedMinor: minor }).optional(),
  tracking: z.strictObject({
    enabled: z.boolean(), active: z.boolean(), sessionId: id.optional(), startedAt: date.optional(), lastSeq: count.optional(),
    lastSampleAt: date.optional(), accuracyMeters: z.number().optional(),
  }).optional(),
  features: z.strictObject({ proofCodeRequired: z.boolean(), agentCodEnabled: z.boolean() }).optional(),
});

export const DispatchBoard = z.strictObject({
  orders: z.array(z.strictObject({
    orderId: id, orderNumber: z.string(), status: fulfillment, stockState: z.string().optional(), paymentMethod: z.enum(["cod", "online"]),
    totalMinor: minor, deliveryDate: day.optional(), deliveryLabel: z.string().optional(), zoneId: id.optional(), zoneName: z.string().optional(),
    assignment: DeliveryAssignment.nullable(),
  })),
  agents: z.array(DeliveryAgent),
  metrics: z.strictObject({
    awaitingDispatch: count, activeAgents: count, availableAgents: count, completedDeliveries: count, failedDeliveries: count,
    completionRate: z.number().nullable(), codCollectionsTotal: count, openCashHandovers: count,
  }),
});

export const TrackingSessionInfo = z.strictObject({ sessionId: id, startedAt: date, expiresAt: date, minIntervalSeconds: count });
export const LocationAck = z.strictObject({ accepted: z.boolean(), seq: count, receivedAt: date, qualityWarning: z.string().optional() });
export const TrackingStop = z.strictObject({ stopped: z.boolean() });
export const AgentCodReceipt = z.strictObject({ orderNumber: z.string(), amountMinor: minor, collectedAt: date });
export const DeliveryCodeIssued = z.strictObject({ orderNumber: z.string(), code: z.string(), expiresAt: date });
export const ExceptionResolved = z.strictObject({ orderNumber: z.string(), status: fulfillment, action: z.string(), note: z.string() });

export const OrderLiveTracking = z.strictObject({
  orderNumber: z.string(), status: fulfillment,
  delivery: z.strictObject({ date: day, label: z.string(), startsAt: date, endsAt: date }).optional(),
  timeline: z.array(z.strictObject({ status: fulfillment, at: date, source: z.string(), reason: z.string().optional() })),
  assignment: z.strictObject({
    status: z.enum(assignmentStatuses), partnerName: z.string().optional(), vehicleType: z.enum(vehicleTypes).optional(),
    pickedUpAt: date.optional(), completedAt: date.optional(),
  }).optional(),
  tracking: z.strictObject({
    enabled: z.boolean(), available: z.boolean(), mapProvider: z.string(), routingProvider: z.string(), etaAvailable: z.boolean(),
    location: z.strictObject({
      lat: z.number(), lng: z.number(), accuracyMeters: z.number(), receivedAt: date, qualityWarning: z.string().optional(),
    }).optional(),
  }),
  proofCode: z.strictObject({ enabled: z.boolean(), active: z.boolean(), expiresAt: date.optional() }),
});

export const CashHandover = z.strictObject({
  id, handoverRef: z.string(), agentId: id, collectionCount: count, expectedMinor: minor, handedOverMinor: minor,
  discrepancyMinor: z.number().int(), status: z.enum(handoverStatuses), recordedAt: date, reconciledAt: date.optional(),
  note: z.string().optional(), version: count,
});

export const AgentCashLedger = z.strictObject({
  summary: z.strictObject({ totalCollectedMinor: minor, reconciledMinor: minor, pendingCustodyMinor: minor }),
  collections: z.array(z.strictObject({
    id, orderNumber: z.string(), amountMinor: minor, collectedAt: date, custodyStatus: z.string(), reference: z.string().optional(),
  })),
  handovers: z.array(CashHandover),
});

/* ---------- Phase 14 Administration & Business Intelligence ---------- */

export const AdminMe = z.strictObject({
  userId: id, profile: z.string().nullable(), permissions: z.array(z.string()), active: z.boolean(), isBootstrapOwner: z.boolean(),
});
export const AdminDashboard = z.strictObject({
  generatedAt: date, currency: z.literal("INR"), period: z.any(), metrics: z.record(z.string(), z.any()),
  unavailable: z.record(z.string(), z.any()), definitions: z.record(z.string(), z.string()), exceptionsPreview: z.array(z.any()),
});
export const AdminAnalyticsPayload = z.record(z.string(), z.any());
export const AdminExceptions = z.strictObject({
  generatedAt: date, total: count, countsByPriority: z.strictObject({ high: count, medium: count, low: count }),
  items: z.array(z.strictObject({
    type: z.string(), priority: z.enum(["high", "medium", "low"]), reference: z.string(), summary: z.string(), at: date.optional(), href: z.string(),
  })),
});
export const AdminCustomer = z.strictObject({
  id, name: z.string(), email: z.email(), phone: z.string().nullable(), status: z.string(), emailVerified: z.boolean(),
  lastLoginAt: date.nullable(), createdAt: date, orderCount: count, observedSpendMinor: minor, closureRequest: z.any().optional(),
});
export const AdminCustomerDetail = AdminCustomer.extend({
  recentOrders: z.array(z.any()), subscriptions: z.array(z.any()),
  paymentSummary: z.strictObject({ totalCapturedMinor: minor, totalRefundedMinor: minor }),
  restrictions: z.array(z.any()), closureRequests: z.array(z.any()),
});
export const AdminStaffMember = z.strictObject({
  id, name: z.string(), email: z.email(), accountStatus: z.string(), profile: z.string().nullable(), title: z.string().nullable(),
  active: z.boolean(), permissions: z.array(z.string()), isBootstrapOwner: z.boolean(), version: count,
  lastLoginAt: date.nullable(), createdAt: date, deactivatedAt: date.optional(),
});
export const StaffDeactivated = z.strictObject({ deactivated: z.boolean(), userId: id });
export const AdminReportRecord = z.strictObject({
  id, reportRef: z.string(), type: z.string(), format: z.literal("csv"), status: z.string(), requiredPermission: z.string(),
  purpose: z.string(), filters: z.record(z.string(), z.any()), columns: z.array(z.string()), rowCount: count, truncated: z.boolean(),
  sizeBytes: count, expiresAt: date, createdAt: date,
});
export const AdminAuditEvent = z.strictObject({
  id, type: z.string(), resourceType: z.string(), resourceId: id, label: z.string().nullable(),
  actor: z.strictObject({ id, name: z.string(), role: z.string() }).nullable(), service: z.string().nullable(),
  reason: z.string().nullable(), outcome: z.string().nullable(), operationId: z.string().nullable(), requestId: z.string().nullable(),
  fields: z.array(z.string()), createdAt: date,
});
export const BusinessSettingsView = z.strictObject({
  version: count, displayName: z.string(), legalBusinessName: z.string().nullable(), invoiceAddress: z.string().nullable(),
  gstReference: z.string().nullable(), supportEmail: z.string().nullable(), supportPhone: z.string().nullable(),
  currency: z.literal("INR"), timeZone: z.literal("Asia/Kolkata"), defaultLowStockThreshold: count.nullable(),
  selectionDeadlineHoursBefore: count, cancellationCutoffMinutes: count, deliveryPolicyNote: z.string().nullable(),
  cancellationPolicyNote: z.string().nullable(), effectiveFrom: date.nullable(), updatedAt: date.nullable(),
  runtimeCapabilities: z.record(z.string(), z.any()), history: z.array(z.any()),
});
export const OperationsHealth = z.strictObject({
  checkedAt: date, database: z.string(), capabilities: z.record(z.string(), z.any()),
  jobs: z.strictObject({ paymentExhausted: count, subscriptionExhausted: count }),
  exceptions: z.strictObject({ total: count, byPriority: z.strictObject({ high: count, medium: count, low: count }) }),
});

/* ---------- Phase 15 Engagement, Notifications, Support & Help ---------- */

export const PublicReviewSummary = z.strictObject({
  product: z.strictObject({ id, slug: z.string(), name: z.string() }),
  summary: z.strictObject({ count, sum: count, average: z.number().nullable(), distribution: z.record(z.string(), count), percentages: z.record(z.string(), z.number()) }),
  reviews: z.array(z.any()),
});
export const ReviewEligibility = z.strictObject({ windowDays: count, items: z.array(z.any()) });
export const CustomerReviewItem = z.record(z.string(), z.any());
export const ReviewCreated = z.strictObject({ id, status: z.string(), version: count.optional() });
export const ReviewReported = z.strictObject({ reported: z.boolean(), duplicate: z.boolean() });
export const ReviewHelpful = z.strictObject({ helpful: z.boolean(), helpfulCount: count });
export const ReviewReplied = z.strictObject({ id, reply: z.strictObject({ text: z.string(), repliedAt: date }) });
export const NotificationItem = z.strictObject({
  id, category: z.string(), title: z.string(), body: z.string(), href: z.string().nullable(), readAt: date.nullable(), createdAt: date,
});
export const UnreadCount = z.strictObject({ unread: count });
export const NotificationRead = z.strictObject({ id, readAt: date });
export const NotificationsMarkedAll = z.strictObject({ markedRead: count, cutoff: date });
export const PushSubscribed = z.strictObject({ subscribed: z.boolean() });
export const PushRemoved = z.strictObject({ removed: z.boolean() });
export const DeliveryAttemptRow = z.record(z.string(), z.any());
export const DeliveryRetryAck = z.strictObject({ id, status: z.string() });
export const SupportTicketSummary = z.record(z.string(), z.any());
export const SupportMessageItem = z.record(z.string(), z.any());
export const SupportAttachmentMeta = z.strictObject({ id, filename: z.string(), sizeBytes: count, mimeType: z.string(), expiresAt: date });
export const HelpArticleView = z.strictObject({
  id, title: z.string(), slug: z.string(), category: z.string(), summary: z.string().nullable(),
  body: z.string(), status: z.string(), publishedAt: date.nullable(), version: count, updatedAt: date,
});
export const EngagementAnalytics = z.record(z.string(), z.any());
