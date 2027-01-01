import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import * as api from "../../server/src/utils/cart-fields.js";
import { couponPhases, couponReasons, lineStates } from "../../src/lib/cart-labels.js";
import {
  addChoice, agree, changeChoice, choiceKey, dropRejected, emptyGuestCart, finishMerge, hasMergeWork, maxKits, maxLines, mergeSummary,
  pendingFor, previewRequest, readGuestCart, rejectedFor, removeChoice, startMerge, uncheckedLine, undoMerge,
} from "../../src/lib/guest-cart.js";
import { rememberWish, takeWish } from "../../src/lib/wish-intent.js";

const id = (letter) => letter.repeat(24);
const meal = (letter = "a", more = {}) => ({ productId: id(letter), variantId: "PALAK-2", addOns: [], quantity: 1, ...more });
const roti = { addOnId: "extra-roti", quantity: 1 }, raita = { addOnId: "raita", quantity: 2 };
const read = (value) => readGuestCart(typeof value === "string" ? value : JSON.stringify(value));
const cartOf = (...choices) => choices.reduce((cart, choice) => addChoice(cart, choice).cart, emptyGuestCart);

test("the words for carts and coupons match the API", () => {
  assert.deepEqual(lineStates.map(([code]) => code), [...api.lineStates]);
  assert.deepEqual(couponPhases.map(([code]) => code).sort(), [...api.couponPhases].sort());
  assert.deepEqual([...couponReasons].sort(), [...api.couponProblems].sort());
  assert.equal(maxLines, api.maxCartLines);
});

test("extras in another order are the same selection, and other amounts are not", () => {
  assert.equal(choiceKey(meal("a", { addOns: [roti, raita] })), choiceKey(meal("a", { addOns: [raita, roti] })));
  assert.notEqual(choiceKey(meal("a", { addOns: [roti] })), choiceKey(meal("a", { addOns: [{ ...roti, quantity: 2 }] })));
  assert.notEqual(choiceKey(meal("a")), choiceKey(meal("a", { variantId: "PALAK-4" })));
  const cart = cartOf(meal("a", { addOns: [roti, raita] }), meal("a", { addOns: [raita, roti], quantity: 2 }), meal("a"));
  assert.deepEqual(cart.items.map(({ quantity }) => quantity), [3, 1]);
});

test("a cart survives saving and reading, without anything that is not needed", () => {
  const { cart: first, ref } = addChoice(emptyGuestCart, { ...meal("a", { addOns: [{ ...roti, name: "Extra Roti" }] }), name: "Palak Paneer Kit", label: "2 servings", servings: 2 });
  const cart = agree(first, ref, { unitAmountMinor: 53700, revision: "0123456789abcdef", kit: { name: "Palak Paneer Kit" }, label: "2 servings", servings: 2 });
  const again = read({ ...cart, token: "secret", items: cart.items.map((item) => ({ ...item, email: "someone@example.test" })) });
  assert.deepEqual(again, { cart: { version: 1, items: [{ ...cart.items[0] }], coupon: null, held: {} }, damaged: false });
  assert.deepEqual(previewRequest(again.cart).items, [{ ref, ...meal("a", { addOns: [roti] }), acceptedUnitMinor: 53700, acceptedRevision: "0123456789abcdef" }]);
  assert.equal(previewRequest(emptyGuestCart), null);
  assert.equal(uncheckedLine(cart.items[0]).unitAmountMinor, null, "no price is shown before the API has answered");
});

test("damaged and foreign data is recognised, and readable lines are kept", () => {
  assert.deepEqual(readGuestCart(null), { cart: emptyGuestCart, damaged: false });
  for (const broken of ["{not json", "7", "null", '"text"', '{"items":"many"}']) {
    const { cart, damaged } = read(broken);
    assert.deepEqual([cart.items.length, damaged], [0, true], broken);
  }
  const bad = [null, 5, [], meal("z"), { ...meal(), variantId: undefined }, meal("b", { quantity: 0 }), meal("b", { quantity: 1.5 }), meal("b", { quantity: 1e9 }), meal("b", { addOns: [{ addOnId: "../x" }] }), meal("b", { addOns: [roti, roti] }), meal("b", { addOns: "roti" })];
  const { cart, damaged } = read({ version: 1, items: [...bad, meal("a")], coupon: "<script>" });
  assert.deepEqual([cart.items.map(({ productId }) => productId), cart.coupon, damaged], [[id("a")], null, true]);
  assert.equal(read({ version: 1, items: Array.from({ length: maxLines + 1 }, (_, index) => meal("a", { variantId: `SIZE-${index}` })) }).damaged, true);
});

test("older and newer documents are read as far as they are understood", () => {
  const plain = read([{ ...meal(), addOns: ["extra-roti"] }, { ...meal("b"), quantity: undefined }]);
  assert.deepEqual([plain.damaged, plain.cart.items.map(({ addOns, quantity }) => [addOns, quantity])], [false, [[[roti], 1], [[], 1]]]);
  assert.deepEqual([read({ version: 9, items: [meal()], future: {} }).cart.version, read({ version: 9, items: [meal()] }).cart.items.length], [1, 1]);
  const twins = read({ items: [{ ...meal(), ref: "one" }, { ...meal(), ref: "two" }, { ...meal("b"), ref: "one" }] }).cart.items;
  assert.deepEqual([twins.length, twins[0].quantity, new Set(twins.map(({ ref }) => ref)).size], [2, 2, 2]);
  assert.equal(read({ items: [meal("a", { quantity: 40 })] }).cart.items[0].quantity, 40, "a high number is kept, so that the API can report it");
});

test("limits are refused and nothing is cut down silently", () => {
  const { cart, ref } = addChoice(emptyGuestCart, meal("a", { quantity: 24 }));
  assert.throws(() => addChoice(cart, meal("a", { quantity: 2 })), { code: "QUANTITY_LIMIT", message: /26/ });
  assert.throws(() => changeChoice(cart, ref, { quantity: maxKits + 1 }), { code: "QUANTITY_LIMIT" });
  assert.equal(cart.items[0].quantity, 24);
  const full = cartOf(...Array.from({ length: maxLines }, (_, index) => meal("a", { variantId: `SIZE-${index}` })));
  assert.throws(() => addChoice(full, meal("b")), { code: "CART_LIMIT" });
  assert.throws(() => changeChoice(cart, "gone", { quantity: 1 }), { code: "CART_LINE_NOT_FOUND" });
});

test("an edit keeps the line, joins an equal one, and asks for the price again", () => {
  let cart = cartOf(meal("a"), meal("a", { variantId: "PALAK-4", quantity: 2 }));
  const [first, second] = cart.items;
  cart = agree(cart, first.ref, { unitAmountMinor: 49800, revision: "0123456789abcdef", kit: { name: "Palak" }, label: "2", servings: 2 });
  assert.equal(changeChoice(cart, first.ref, { quantity: 3 }).cart.items[0].acceptedUnitMinor, 49800, "a quantity does not change the unit price");
  assert.equal(changeChoice(cart, first.ref, { addOns: [roti] }).cart.items[0].acceptedUnitMinor, undefined);
  const joined = changeChoice(cart, first.ref, { variantId: "PALAK-4" });
  assert.deepEqual([joined.ref, joined.cart.items.map(({ quantity }) => quantity)], [second.ref, [3]]);
  assert.equal(removeChoice({ ...joined.cart, coupon: "SAVE10" }, second.ref).coupon, null);
});

test("a merge keeps its key until the API has answered, and refused lines stay with their owner", () => {
  const cart = cartOf(meal("a"), meal("b"), meal("c"));
  const started = startMerge(cart, "asha"), pending = pendingFor(started, "asha");
  assert.deepEqual([started.items.length, pending.items.length], [0, 3]);
  const later = startMerge(addChoice(started, meal("d")).cart, "asha");
  assert.equal(pendingFor(later, "asha").key, pending.key, "an unfinished request is repeated as it was");
  assert.deepEqual([pendingFor(started, "ravi"), rejectedFor(started, "ravi"), hasMergeWork(started, "ravi")], [null, [], false]);

  const restored = read(started).cart;
  assert.deepEqual(pendingFor(restored, "asha"), pending, "a closed tab does not lose it");
  const [a, b, c] = pending.items;
  const results = [{ ref: a.ref, result: "accepted" }, { ref: b.ref, result: "changed" }, { ref: c.ref, result: "rejected", message: "Too many kits." }];
  const done = finishMerge(restored, "asha", results);
  assert.deepEqual([pendingFor(done, "asha"), rejectedFor(done, "asha").map(({ productId, message }) => [productId, message])], [null, [[id("c"), "Too many kits."]]]);
  assert.deepEqual(rejectedFor(read(done).cart, "asha"), rejectedFor(done, "asha"));
  assert.match(mergeSummary(results), /^2 selections from this device are now in your cart\. 1 of them needs a look.* 1 selection could not be added\.$/);
  assert.equal(mergeSummary([]), "");
  assert.deepEqual(dropRejected(done, "asha", c.ref).held, {});
  assert.equal(finishMerge(restored, "asha", []).held.asha.rejected.length, 3, "a line without an answer is never lost");
  assert.deepEqual(undoMerge(started, "asha"), { ...cart, held: {} });
});

test("a damaged request gets a new key, because it is not the same request any more", () => {
  const started = startMerge(cartOf(meal("a"), meal("b")), "asha"), { key, items } = pendingFor(started, "asha");
  const { cart, damaged } = read({ ...started, held: { asha: { pending: { key, items: [items[0], { ...items[1], productId: "?" }] } } } });
  assert.equal(damaged, true);
  assert.notEqual(pendingFor(cart, "asha").key, key);
  assert.equal(read({ items: [], held: [] }).damaged, true);
});

beforeEach(() => {
  const values = new Map();
  globalThis.sessionStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
});
test("a wish waits for the sign-in once and for half an hour", () => {
  rememberWish({ id: id("a"), name: "Palak Paneer Kit", secret: 1 });
  assert.deepEqual(takeWish(), { id: id("a"), name: "Palak Paneer Kit" });
  assert.equal(takeWish(), null);
  rememberWish({ id: id("a"), name: "Palak" });
  assert.equal(takeWish(Date.now() + 31 * 60_000), null);
  sessionStorage.setItem("foodbox-wish", "{broken");
  assert.equal(takeWish(), null);
});
