import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { Cart, Coupon, Order, Payment, Session, Subscription, User } from "../src/models/index.js";
import { prepareCatalogSeed } from "../src/services/catalog-seed.js";

const objectId = () => new Types.ObjectId();

test("seed fixtures retain the existing slugs, variants and integer prices", async () => {
  const { categoryDocs, addOnDocs, recipeDocs, kitDocs } = await prepareCatalogSeed();
  assert.equal(categoryDocs.length, 8);
  assert.equal(kitDocs.length, 9);
  const bySlug = (documents, slug) => documents.find((document) => document.slug === slug);
  const family = bySlug(kitDocs, "family-feast"), palak = bySlug(kitDocs, "palak-paneer");
  assert.equal(family.configurations[0].priceMinor, 59900);
  assert.equal(family.configurations[0].servings, 4);
  assert.equal(bySlug(addOnDocs, "extra-roti").priceMinor, 3900);
  assert.equal(bySlug(recipeDocs, "family-feast").nutrition, undefined, "An unclear basis stays unknown.");
  assert.deepEqual(palak.configurations.map(({ sku, servings, priceMinor }) => [sku, servings, priceMinor]), [
    ["KIT-PALAK-PANEER-1", 1, 24900], ["KIT-PALAK-PANEER-2", 2, 49800],
    ["KIT-PALAK-PANEER-3", 3, 74700], ["KIT-PALAK-PANEER-4", 4, 99600],
  ]);
  assert.deepEqual(bySlug(recipeDocs, "palak-paneer").nutrition.toObject(), { energyKcal: 320, proteinG: 18, carbsG: 22, fatG: 16 });
});

test("order validates its historical line, subtotal, and total independently", async () => {
  const order = new Order({
    user: objectId(),
    address: {
      recipientName: "Test Customer", phone: "+919000000000", line1: "Example Street",
      city: "Mumbai", state: "Maharashtra", postalCode: "400001",
    },
    items: [{
      mealKit: objectId(), slug: "family-feast", name: "Family Feast",
      configurationSku: "KIT-FAMILY-FEAST-4", recipeVersion: 1, servings: 4,
      quantity: 2, baseUnitAmountMinor: 59900,
      addOns: [{ code: "extra-roti", name: "Extra Roti", unitAmountMinor: 3900 }],
      lineAmountMinor: 127600,
    }],
    pricing: { subtotalMinor: 127600, deliveryMinor: 4000, discountMinor: 2000, taxMinor: 1000, totalMinor: 130600 },
  });
  await order.validate();
  assert.match(order.orderNumber, /^FBX-[A-F0-9]{32}$/);
  const stored = Order.hydrate(order.toObject());
  stored.items[0].name = "Changed name";
  await assert.rejects(stored.validate(), /snapshots cannot be modified/);
  // Older orders have no quantity on an extra, which means one. Newer ones count every unit.
  const several = new Order({ ...order.toObject(), pricing: { subtotalMinor: 135400, deliveryMinor: 0, discountMinor: 0, taxMinor: 0, totalMinor: 135400 } });
  several.items[0].addOns[0].quantity = 2;
  several.items[0].lineAmountMinor = 135400;
  await several.validate();
  order.items[0].lineAmountMinor = 119800;
  await assert.rejects(order.validate(), /unit price, add-ons, and quantity/);
  order.items[0].lineAmountMinor = 127600;
  order.pricing.subtotalMinor = 127601;
  await assert.rejects(order.validate(), /sum of the order lines/);
  order.pricing.subtotalMinor = 127600;
  order.pricing.totalMinor = 130599;
  await assert.rejects(order.validate(), /match its price breakdown/);
});

test("cart ownership is exclusive, and accounts and sessions keep their safety rules", async () => {
  const cart = new Cart({ user: objectId(), guestTokenDigest: "f".repeat(64) });
  await assert.rejects(cart.validate(), /exactly one customer or guest owner/);
  await new Cart({ guestTokenDigest: "f".repeat(64) }).validate();

  const ttl = Session.schema.indexes().find(([keys]) => keys.expiresAt === 1);
  assert.equal(ttl[1].expireAfterSeconds, 0);
  for (const field of ["tokenDigest", "previousDigests"]) assert.equal(Session.schema.path(field).options.select, false);
  await assert.rejects(new Session({ user: objectId(), tokenDigest: "raw-token", lastUsedAt: new Date(), expiresAt: new Date() }).validate(), /tokenDigest/);

  const account = { name: "Test", email: "Buyer@Example.test" };
  const user = new User(account);
  await user.validate();
  assert.deepEqual([user.role, user.status, user.email], ["CUSTOMER", "PENDING_VERIFICATION", "buyer@example.test"]);
  await assert.rejects(new User({ ...account, status: "ACTIVE" }).validate(), /verified email/);
  await assert.rejects(new User({ ...account, role: "OWNER" }).validate(), /role/);
  assert.equal(User.schema.path("passwordHash").options.select, false);
  assert.equal(User.schema.indexes().find(([keys]) => keys.googleId)[1].unique, true);
});

test("payments, coupons and subscriptions reject inconsistent values", async () => {
  const payment = new Payment({
    order: objectId(), provider: "test", method: "card", attemptNumber: 1,
    amountMinor: 1000, capturedMinor: 1000, refundedMinor: 1001,
  });
  await assert.rejects(payment.validate(), /cannot exceed the captured amount/);

  const coupon = new Coupon({
    code: "weekend", discountType: "percentage", discountBasisPoints: 1250, amountMinor: 500,
    startsAt: new Date("2026-03-01"), expiresAt: new Date("2026-03-02"),
  });
  await assert.rejects(coupon.validate(), /without a fixed amount/);
  assert.equal(coupon.code, "WEEKEND");

  const subscription = new Subscription({
    user: objectId(), plan: objectId(), planVersion: 1, address: objectId(), zone: objectId(),
    billingMode: "AUTO_RENEWAL", status: "AWAITING_AUTHORIZATION", frequency: "WEEKLY", servings: 2, mealsPerBox: 2,
    meals: [{ mealKit: objectId(), quantity: 2 }],
    baselineItems: [{
      mealKit: objectId(), slug: "family-feast", name: "Family Feast",
      configurationSku: "KIT-FAMILY-FEAST-2", recipeVersion: 1, servings: 2,
      quantity: 2, baseUnitAmountMinor: 50000, addOns: [], lineAmountMinor: 100000,
    }],
    deliveryTime: "10:00", startDate: "2027-01-10", anchorDate: "2027-01-10",
    agreement: {
      currency: "INR", subtotalMinor: 100000, savingMinor: 0, deliveryMinor: 0, taxMinor: 0, deliveryTaxMinor: 0,
      totalMinor: 100000, taxMode: "inclusive", taxRevision: "a".repeat(16),
    },
    policyVersion: "2026-12-1", consentedAt: new Date(),
  });
  await assert.rejects(subscription.validate(), /needs a gateway record/);
  const manual = new Subscription({
    ...subscription.toObject(), billingMode: "MANUAL_RENEWAL", status: "ACTIVE",
    provider: { name: "razorpay", account: "test", startAt: new Date("2027-01-07"), totalCount: 52 },
  });
  await assert.rejects(manual.validate(), /has no gateway subscription/);
});
