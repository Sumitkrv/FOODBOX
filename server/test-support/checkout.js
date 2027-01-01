// A small shop with one made-up delivery area, for tests of the checkout.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { checkDelivery } from "../src/services/delivery-check.js";
import { checkStock } from "../src/services/stock-check.js";
import { startApi } from "./api.js";
import { catalogueApi, sampleCatalogue } from "./catalogue.js";
import { checkoutSteps, testAddress, testSlot, testZone } from "./delivery.js";

export const day = 86_400_000;
export const ok = (reply, status = 200) => {
  assert.equal(reply.status, status, JSON.stringify(reply.error));
  return reply.data;
};
export const failed = (reply, status, code) => assert.deepEqual([reply.status, reply.error?.code], [status, code], JSON.stringify(reply.error ?? reply.data));

export async function startShop(t, name, options) {
  const api = await startApi(t, name, options), { models } = api;
  const admin = await catalogueApi(api), catalogue = await sampleCatalogue(admin);
  const palak = catalogue.products["palak-paneer"];
  const zone = await testZone({ baseFeeMinor: 4900 });
  const shop = {
    ...catalogue, api, admin, models, palak, zone,
    slot: (fields, area = zone) => testSlot(area, fields),
    coupon: (code, fields = {}) => admin.create("coupons", { code, discountType: "percentage", discountBasisPoints: 1000, startsAt: new Date(Date.now() - day), expiresAt: new Date(Date.now() + day), state: "active", ...fields }),
    /** Held and committed places of a slot. */
    places: async ({ id }) => { const slot = await models.DeliverySlot.findById(id).lean(); return [slot.heldCapacity, slot.committedCapacity]; },
    reserved: async (ingredient) => (await models.StockBatch.find({ ingredient: ingredient.id }).lean()).reduce((sum, { reservedMilli }) => sum + reservedMilli, 0) / 1000,
    /** Lets a hold run out by moving its end into the past, instead of waiting for it. */
    async runOut(id) {
      const past = new Date(Date.now() - 1000), checkout = await models.CheckoutSession.findById(id).lean();
      await Promise.all([
        models.CheckoutSession.collection.updateOne({ _id: checkout._id }, { $set: { expiresAt: past } }),
        models.InventoryReservation.collection.updateOne({ _id: checkout.inventoryReservation }, { $set: { expiresAt: past } }),
        models.SlotReservation.collection.updateOne({ _id: checkout.slotReservation }, { $set: { expiresAt: past } }),
        checkout.couponRedemption && models.CouponRedemption.collection.updateOne({ _id: checkout.couponRedemption }, { $set: { expiresAt: past } }),
      ]);
    },
    /** Every number in the database agrees with the records behind it. */
    async consistent() {
      const [delivery, stock] = [await checkDelivery(), await checkStock()];
      assert.deepEqual([delivery.errors, stock.errors], [[], []]);
      assert.equal(await models.StockBatch.countDocuments({ $or: [{ onHandMilli: { $lt: 0 } }, { reservedMilli: { $lt: 0 } }] }), 0);
    },
    async person(personName, fields) {
      await api.account(`${personName}@example.test`, { name: personName });
      const client = await api.login(`${personName}@example.test`), steps = checkoutSteps(client.send);
      const cart = async () => ok(await client.request("/cart"));
      const person = {
        ...client, client, cart, steps, address: ok(await client.post("/users/me/addresses", testAddress(fields)), 201),
        add: async (product = palak, fields2 = { addOns: [{ addOnId: "extra-roti", quantity: 1 }] }) => ok(await client.send("POST", "/cart/items", { productId: product.id, variantId: product.variants[0].id, ...fields2 }, { "Idempotency-Key": randomUUID() })),
        apply: async (code) => ok(await client.send("POST", "/cart/coupon", { code, version: (await cart()).version })),
        quote: async (slot) => steps.quote(person.address, slot, (await cart()).version),
        async prepare(slot, key) {
          const { version } = await cart(), quote = ok(await steps.quote(person.address, slot, version));
          return steps.prepare(person.address, slot, version, quote.fingerprint, key);
        },
        read: async (id) => ok(await client.request(`/checkout/sessions/${id}`)),
        cancel: (id) => client.send("POST", `/checkout/sessions/${id}/cancel`),
      };
      return person;
    },
  };
  return shop;
}
