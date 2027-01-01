import assert from "node:assert/strict";
import { test } from "node:test";
import {
  billingModes as apiBillingModes, cycleStatuses as apiCycleStatuses, frequencies as apiFrequencies, menuStatuses as apiMenuStatuses,
  planStatuses as apiPlanStatuses, pricingStrategies as apiPricingStrategies, subscriptionStatuses as apiSubscriptionStatuses,
} from "../../server/src/utils/subscription-fields.js";
import { cleanBoxDraft } from "../../src/lib/box-draft.js";
import {
  billingModes, cycleStatuses, frequencies, istMoment, mealCountTotal, menuStatuses, planStatuses, pricingStrategies, subscriptionStatuses,
  subscriptionTone, toIstInputs,
} from "../../src/lib/subscription-labels.js";

const codes = (pairs) => pairs.map(([code]) => code).sort();

test("subscription labels match the API vocabulary exactly", () => {
  assert.deepEqual(codes(menuStatuses), [...apiMenuStatuses].sort());
  assert.deepEqual(codes(planStatuses), [...apiPlanStatuses].sort());
  assert.deepEqual(codes(pricingStrategies), [...apiPricingStrategies].sort());
  assert.deepEqual(codes(frequencies), [...apiFrequencies].sort());
  assert.deepEqual(codes(billingModes), [...apiBillingModes].sort());
  assert.deepEqual(codes(subscriptionStatuses), [...apiSubscriptionStatuses].sort());
  assert.deepEqual(codes(cycleStatuses), [...apiCycleStatuses].sort());
});

test("box draft keeps only safe selection fields and ignores prices or personal data", () => {
  const validId = "a".repeat(24);
  const mealId = "b".repeat(24);
  const cleaned = cleanBoxDraft({
    planId: validId,
    menuId: validId,
    servings: 2,
    targetMeals: 3,
    purchase: "subscription",
    frequency: "FORTNIGHTLY",
    billingMode: "AUTO_RENEWAL",
    meals: [
      { productId: mealId, quantity: 2, addOns: [{ addOnId: "extra-roti", quantity: 1 }], priceMinor: 999 },
      { productId: "bad-id", quantity: 1 },
    ],
    email: "secret@example.test",
    priceMinor: 100,
    accept: true,
  });
  assert.equal("email" in cleaned, false);
  assert.equal("priceMinor" in cleaned, false);
  assert.equal("accept" in cleaned, false);
  assert.equal(cleaned.meals.length, 1);
  assert.equal("priceMinor" in cleaned.meals[0], false);
  assert.equal(mealCountTotal(cleaned.meals), 2);
});

test("IST moment formatting round-trips cleanly and tones distinguish terminal states", () => {
  const iso = istMoment("2027-01-15", "18:30");
  assert.equal(iso, "2027-01-15T18:30:00+05:30");
  assert.deepEqual(toIstInputs(iso), { date: "2027-01-15", time: "18:30" });
  assert.match(subscriptionTone("ACTIVE"), /emerald/);
  assert.match(subscriptionTone("RECONCILIATION_REQUIRED"), /red/);
  assert.match(subscriptionTone("AWAITING_AUTHORIZATION"), /amber/);
  assert.match(subscriptionTone("CANCELLED"), /gray/);
});
