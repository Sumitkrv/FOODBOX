import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEnv } from "../src/config/env.js";
import { allocateBox, boxPrice, planContentProblems, priceBox } from "../src/services/box-pricing.js";
import { boxRuleProblems } from "../src/services/boxes.js";
import { menusFor, menuForDate, selectionOpen } from "../src/services/menus.js";
import { createRazorpayProvider } from "../src/services/razorpay-provider.js";
import { chargeMoment, horizonDate, nextOccurrence, occurrenceDate, occurrencesBetween } from "../src/services/schedule.js";
import { fixedAmountProblems } from "../src/services/subscription-cycles.js";
import { billingModesOffered } from "../src/services/subscriptions.js";
import { cycleTransitions, subscriptionTransitions } from "../src/utils/subscription-fields.js";
import { boxQuote, enroll, menuCreate, planCreate, verify } from "../src/validators/subscriptions.js";
import { fakeRazorpay, testSettings } from "../test-support/fake-razorpay.js";

const oid = (n) => n.toString(16).padStart(24, "0");

test("weekly, fortnightly, and monthly scheduling handle month ends, leap years, and year boundaries", () => {
  assert.equal(occurrenceDate("2026-12-28", "WEEKLY", 0), "2026-12-28");
  assert.equal(occurrenceDate("2026-12-28", "WEEKLY", 1), "2027-01-04");
  assert.equal(occurrenceDate("2026-12-28", "FORTNIGHTLY", 1), "2027-01-11");

  // Monthly never drifts after clamping to February's last day (non-leap vs leap year).
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => occurrenceDate("2027-01-31", "MONTHLY", n)),
    ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"],
  );
  assert.deepEqual(
    [0, 1, 2].map((n) => occurrenceDate("2028-01-31", "MONTHLY", n)),
    ["2028-01-31", "2028-02-29", "2028-03-31"],
  );

  assert.deepEqual(occurrencesBetween("2027-01-01", "WEEKLY", "2027-01-10", "2027-01-25"), [
    { number: 2, date: "2027-01-15" },
    { number: 3, date: "2027-01-22" },
  ]);
  assert.deepEqual(nextOccurrence("2027-01-01", "FORTNIGHTLY", "2027-01-10"), { number: 1, date: "2027-01-15" });
  // 10:00 IST (UTC+05:30) is 04:30 UTC, three days before delivery date.
  assert.equal(chargeMoment("2027-01-15", 3).toISOString(), "2027-01-12T04:30:00.000Z");
  assert.equal(horizonDate(new Date("2027-01-01T12:00:00.000Z"), 28), "2027-01-29");
});

test("box pricing engine validates plans, computes integer paise, and allocates remainders exactly", () => {
  const fixedPlan = {
    minMeals: 2, maxMeals: 3, servings: [2, 4], subscriptionDiscountBps: 1000, subscriptionEligible: true, frequencies: ["WEEKLY"],
    pricing: {
      strategy: "FIXED",
      fixed: [
        { meals: 2, servings: 2, priceMinor: 50000 },
        { meals: 3, servings: 2, priceMinor: 70000 },
        { meals: 2, servings: 4, priceMinor: 90000 },
        { meals: 3, servings: 4, priceMinor: 125000 },
      ],
    },
  };
  assert.deepEqual(planContentProblems(fixedPlan), []);
  assert.equal(boxPrice(fixedPlan, 3, 2), 70000);
  assert.equal(boxPrice(fixedPlan, 4, 2), null);

  // 10000 / 3 = 3333 remainder 1 -> first unit gets 3334, other two get 3333.
  const split = allocateBox([{ id: "a", quantity: 2, premiumMinor: 500 }, { id: "b", quantity: 1, premiumMinor: 0 }], 10000);
  assert.deepEqual(split.map(({ id, quantity, boxUnitMinor }) => [id, quantity, boxUnitMinor]), [
    ["a", 1, 3834], ["a", 1, 3833], ["b", 1, 3333],
  ]);

  const quoted = priceBox(fixedPlan, [
    { quantity: 2, premiumMinor: 4000, addOnsMinor: 1500 },
    { quantity: 1, premiumMinor: 0, addOnsMinor: 0 },
  ], 2, { subscription: true });
  // Base 70000 - 10% (7000) = 63000; surcharge = 8000; add-ons = 3000; total = 74000.
  assert.deepEqual(
    [quoted.baseMinor, quoted.savingMinor, quoted.surchargeMinor, quoted.addOnsMinor, quoted.totalMinor],
    [70000, 7000, 8000, 3000, 74000],
  );
  assert.equal(quoted.lines.reduce((sum, line) => sum + line.quantity * line.boxUnitMinor, 0), 63000 + 8000);

  const perMeal = { ...fixedPlan, pricing: { strategy: "PER_MEAL", perMeal: [{ servings: 2, priceMinor: 25000 }] } };
  assert.equal(boxPrice(perMeal, 3, 2), 75000);
  const perServing = { ...fixedPlan, pricing: { strategy: "PER_SERVING", baseMinor: 5000, perServingMinor: 10000 } };
  assert.equal(boxPrice(perServing, 3, 2), 65000);
  assert.ok(planContentProblems({ ...fixedPlan, autoRenewEligible: true, subscriptionEligible: false }).length);
});

test("box rule checks enforce meal counts, duplicates, categories, diets, add-ons, and menu eligibility", () => {
  const plan = {
    plan: oid(1), minMeals: 2, maxMeals: 3, servings: [2], categories: [oid(10)], diets: ["vegetarian"],
    maxPerRecipe: 2, allowAddOns: true, addOnCodes: ["roti"],
  };
  const menu = {
    menu: oid(2), plans: [oid(1)],
    entries: [
      { mealKit: oid(101), available: true, skus: ["P-2"], premiumMinor: 0, maxPerBox: 1 },
      { mealKit: oid(102), available: true, skus: [], premiumMinor: 5000, maxPerBox: 0 },
      { mealKit: oid(103), available: false, skus: [], premiumMinor: 0, maxPerBox: 0 },
    ],
  };
  const kits = new Map([
    [oid(101), { name: "Dal", status: "published", categories: [oid(10)], facts: { diet: "vegetarian" }, configurations: [{ sku: "P-2", servings: 2, enabled: true }] }],
    [oid(102), { name: "Chicken", status: "published", categories: [oid(10)], facts: { diet: "non_vegetarian" }, configurations: [{ sku: "C-2", servings: 2, enabled: true }] }],
    [oid(103), { name: "Archived", status: "published", categories: [oid(10)], facts: { diet: "vegetarian" }, configurations: [{ sku: "A-2", servings: 2, enabled: true }] }],
  ]);

  assert.deepEqual(boxRuleProblems({ plan, menu, servings: 2, meals: [{ mealKit: oid(101), quantity: 1 }], kits }).map((p) => p.code), ["TOO_FEW_MEALS"]);
  assert.ok(boxRuleProblems({ plan, menu, servings: 2, meals: [{ mealKit: oid(101), quantity: 4 }], kits }).some((p) => p.code === "TOO_MANY_MEALS"));
  assert.ok(boxRuleProblems({ plan, menu, servings: 2, meals: [{ mealKit: oid(101), quantity: 2 }], kits }).some((p) => p.code === "MEAL_REPEATED"));
  assert.ok(boxRuleProblems({ plan, menu, servings: 4, meals: [{ mealKit: oid(101), quantity: 1 }], kits }).some((p) => p.code === "SERVINGS_NOT_ALLOWED"));
  assert.ok(boxRuleProblems({ plan, menu, servings: 2, meals: [{ mealKit: oid(102), quantity: 1, addOns: [{ code: "cheese", quantity: 1 }] }], kits }).some((p) => p.code === "ADD_ON_NOT_ALLOWED"));
  assert.ok(boxRuleProblems({ plan, menu, servings: 2, meals: [{ mealKit: oid(102), quantity: 1 }], kits }).some((p) => p.code === "MEAL_NOT_IN_PLAN"));
  assert.ok(boxRuleProblems({ plan, menu, servings: 2, meals: [{ mealKit: oid(103), quantity: 1 }], kits }).some((p) => p.code === "MEAL_UNAVAILABLE"));
  assert.equal(fixedAmountProblems(menu, [{ mealKit: oid(102), quantity: 1, addOns: [{ code: "roti", quantity: 1 }] }]).length, 2);
});

test("weekly menu precedence prefers zone-specific menus over overlapping general menus", () => {
  const zoneA = oid(20), zoneB = oid(21);
  const general = { menu: oid(1), title: "All", startDate: "2027-01-04", endDate: "2027-01-10", selectionDeadline: new Date("2027-01-03T18:00:00Z"), zones: [] };
  const special = { menu: oid(2), title: "Zone A", startDate: "2027-01-04", endDate: "2027-01-10", selectionDeadline: new Date("2027-01-03T18:00:00Z"), zones: [zoneA] };
  const nextGeneral = { menu: oid(3), title: "Next", startDate: "2027-01-11", endDate: "2027-01-17", selectionDeadline: new Date("2027-01-10T18:00:00Z"), zones: [] };

  assert.equal(menuForDate([general, special, nextGeneral], zoneA, "2027-01-06").title, "Zone A");
  assert.equal(menuForDate([general, special, nextGeneral], zoneB, "2027-01-06").title, "All");
  assert.deepEqual(menusFor([general, special, nextGeneral], zoneA).map((m) => m.title), ["Zone A", "Next"]);
  assert.deepEqual(menusFor([general, special, nextGeneral], null).map((m) => m.title), ["All", "Next"]);
  assert.equal(selectionOpen(general, new Date("2027-01-03T17:59:59Z")), true);
  assert.equal(selectionOpen(general, new Date("2027-01-03T18:00:00Z")), false);
});

test("subscription environment, billing mode gating, validators, state machines, and signature contract", () => {
  const base = { CHECKOUT_TAX_MODE: "inclusive", SUBSCRIPTIONS_ENABLED: "false", SUBSCRIPTIONS_AUTO_BILLING_ENABLED: "false" };
  assert.deepEqual(billingModesOffered(parseEnv(base), null), []);

  const manualOnly = parseEnv({ ...base, SUBSCRIPTIONS_ENABLED: "true" });
  assert.deepEqual(billingModesOffered(manualOnly, null), ["MANUAL_RENEWAL"]);

  assert.throws(() => parseEnv({ ...base, SUBSCRIPTIONS_AUTO_BILLING_ENABLED: "true" }), /SUBSCRIPTIONS_ENABLED/);
  const autoEnv = parseEnv({ ...base, ...testSettings, SUBSCRIPTIONS_ENABLED: "true", SUBSCRIPTIONS_AUTO_BILLING_ENABLED: "true", DELIVERY_BOOKING_HORIZON_DAYS: "7" });
  const fake = fakeRazorpay();
  const provider = createRazorpayProvider(autoEnv.payments.razorpay, { fetch: fake.fetch });
  assert.deepEqual(billingModesOffered(autoEnv, provider), ["MANUAL_RENEWAL", "AUTO_RENEWAL"]);

  // Subscription verification formula is `payment_id|subscription_id`, never the order formula.
  const subSig = fake.subscriptionSignature("sub_Test123", "pay_Test456");
  const orderSig = fake.signature("sub_Test123", "pay_Test456");
  assert.equal(provider.verifySubscription("sub_Test123", "pay_Test456", subSig), true);
  assert.equal(provider.verifySubscription("sub_Test123", "pay_Test456", orderSig), false);

  // Terminal states cannot leave.
  assert.deepEqual(subscriptionTransitions.CANCELLED, []);
  assert.deepEqual(subscriptionTransitions.COMPLETED, []);
  assert.deepEqual(cycleTransitions.ORDER_CONFIRMED, []);

  // Strict Zod schemas reject client prices and unaccepted consent.
  assert.equal(boxQuote.safeParse({ planId: oid(1), menuId: oid(2), servings: 2, meals: [{ productId: oid(3), quantity: 1 }], priceMinor: 100 }).success, false);
  assert.equal(enroll.safeParse({
    planId: oid(1), menuId: oid(2), servings: 2, meals: [{ productId: oid(3), quantity: 1 }], frequency: "WEEKLY", billingMode: "MANUAL_RENEWAL",
    addressId: oid(4), slotId: oid(5), revision: "a".repeat(64), policyVersion: "2026-12-1", accept: false,
  }).success, false);
  assert.equal(verify.safeParse({ razorpayPaymentId: "pay_123456", razorpaySubscriptionId: "sub_123456", razorpaySignature: "a".repeat(64) }).success, true);
  assert.equal(menuCreate.safeParse({ title: "Week 1", startDate: "2027-01-04", endDate: "2027-01-10", selectionDeadline: "2027-01-03T12:00:00Z" }).success, true);
  assert.equal(planCreate.safeParse({ code: "couple-box", name: "Couple Box", minMeals: 2, maxMeals: 4, servings: [2], pricing: { strategy: "PER_SERVING", perServingMinor: 15000 } }).success, true);
});
