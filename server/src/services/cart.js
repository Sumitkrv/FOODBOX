import { Types } from "mongoose";
import { commerceTransaction } from "../config/commerce-transaction.js";
import { lineAddOns, selectionKey } from "../models/cart.js";
import { Cart, CartReceipt, MealKit, Wishlist } from "../models/index.js";
import { AppError } from "../utils/app-error.js";
import { tokenDigest } from "../utils/auth-crypto.js";
import { maxCartLines, maxWishes } from "../utils/cart-fields.js";
import { maxCartBoxes, maxOrderLines } from "../utils/subscription-fields.js";
import { maxKitQuantity } from "../utils/catalog-fields.js";
import { cartBoxes, choiceContext, measureBasket, neededUntil, toMeals } from "./boxes.js";
import { measureCart, measureLines, publicLine, requireOrderable } from "./cart-lines.js";
import { endHeld, openHold } from "./checkout-holds.js";
import { assessCoupon, findCoupon } from "./coupons.js";
import { sumMinor } from "./pricing.js";
import { fingerprintOf, requireSameRequest } from "./stock-ledger.js";
import { kitsPossible, takeKits } from "./stock-requirements.js";

const receiptLifetime = 90 * 86_400_000;

/* ---------- Loading and saving ---------- */

/** The cart of a customer. Its `$locals.hold` is the open checkout, if there is one. It is never saved with the cart. */
export async function activeCart(user, session = null) {
  const cart = await Cart.findOne({ user, status: "active" }).session(session);
  if (cart) cart.$locals.hold = await openHold(user, session);
  return cart;
}
const openCart = async (user, session) => await activeCart(user, session) ?? new Cart({ user });

/** Two first requests may both create the cart, or both use the same key. The database lets one win, and the other starts again. */
export async function cartTransaction(task) {
  try {
    return await commerceTransaction(task);
  } catch (error) {
    if (error.code !== 11000 || !error.keyPattern?.user) throw error;
    return commerceTransaction(task);
  }
}

/** Refuses a change that was made while looking at an older cart. Version 0 is a cart that was never saved. */
export function assertCartVersion(cart, version) {
  if ((cart?.version ?? 0) !== version) {
    throw new AppError(409, "CART_CHANGED", "Your cart changed on another page or device. Review it and try again.");
  }
}

/**
 * Every change goes through here. A checkout that was prepared for the older cart ends in the same
 * transaction, unless its payment has started: that one keeps exactly what the customer agreed to.
 */
async function saveCart(cart, session) {
  if (cart.$locals.hold && !cart.$locals.hold.paying) {
    await endHeld(cart.$locals.hold.id, "INVALIDATED", "CART_CHANGED", { actor: cart.user }, session);
    cart.$locals.hold = null;
  }
  cart.checkedAt = new Date();
  await cart.save({ session });
}

/* ---------- Lines ---------- */

/** Measures the lines and boxes of a cart. What its own checkout already holds counts as available. */
export async function measureOwnBasket(cart, session, options) {
  const credit = cart?.$locals.hold?.stock;
  if (!cart?.boxes.length) return { lines: await measureCart(cart?.items ?? [], session, { ...options, credit }), boxes: [] };
  return measureBasket({ items: cart.items, boxes: await cartBoxes(cart.boxes, session) }, session, { ...options, credit });
}

export const measureOwn = async (cart, session, options) => (await measureOwnBasket(cart, session, options)).lines;

export const isEmptyCart = (cart) => !cart?.items.length && !cart?.boxes.length;

const toSelection = ({ productId, variantId, addOns, quantity }) => ({
  mealKit: productId, configurationSku: variantId, addOns: addOns.map(({ addOnId, quantity: count }) => ({ code: addOnId, quantity: count })), quantity,
});

function findLine(cart, id) {
  const line = cart?.items.id(id);
  if (!line) throw new AppError(404, "CART_LINE_NOT_FOUND", "This selection is no longer in your cart.");
  return line;
}

/** Records what the customer sees and agrees to now, so that only later changes are pointed out. */
function accept(line, measured) {
  line.set({ seenUnitMinor: measured.unitAmountMinor, seenRevision: measured.revision, seenAt: new Date(), name: measured.kit.name });
}

/** Adds a selection, or raises the quantity of the line that is exactly the same. */
export async function appendSelection(user, input, session, cart) {
  cart ??= await openCart(user, session);
  const selection = toSelection(input);
  let line = cart.items.find((item) => selectionKey(item) === selectionKey(selection));
  if (line) {
    if (line.quantity + input.quantity > maxKitQuantity) throw new AppError(422, "QUANTITY_LIMIT", `One selection can hold up to ${maxKitQuantity} kits, and your cart already has ${line.quantity}.`);
    line.quantity += input.quantity;
  } else {
    if (cart.items.length >= maxCartLines) throw new AppError(422, "CART_LIMIT", `Your cart can hold up to ${maxCartLines} selections.`);
    cart.items.push(selection);
    line = cart.items.at(-1);
  }
  const current = (await measureOwn(cart, session)).find(({ id }) => id === line.id);
  requireSeenProduct(input.productRevision, current);
  requireOrderable(current);
  accept(line, current);
  await saveCart(cart, session);
  return cart;
}

/** With a revision, the choice counts only for the product page that the customer looked at. */
function requireSeenProduct(revision, line) {
  if (revision !== undefined && line.blocker?.code !== "PRODUCT_UNAVAILABLE" && line.pageRevision() !== revision) {
    throw new AppError(409, "PRODUCT_CHANGED", "This meal kit changed while you were choosing. Review the new details.");
  }
}

/* ---------- Requests that are sent once and may arrive twice ---------- */

/** Runs an addition once per key. A repeat with the same content returns the stored results and adds nothing. */
async function once({ user, key, kind, input }, session, work) {
  const fingerprint = fingerprintOf(input);
  const previous = await CartReceipt.findOne({ user, key }).session(session).lean();
  if (previous) {
    if (previous.kind !== kind) requireSameRequest(previous, null);
    requireSameRequest(previous, fingerprint);
    return { cart: await activeCart(user, session), results: previous.results.map(({ ref, result, code, message, quantity, ...report }) => ({ ref, result, ...(code && { code, message }), quantity, ...report })), replayed: true };
  }
  const { cart, results = [] } = await work();
  await CartReceipt.create([{ user, key, kind, fingerprint, results, expiresAt: new Date(Date.now() + receiptLifetime) }], { session });
  return { cart, results, replayed: false };
}

export function addToCart(user, input, key) {
  return cartTransaction(async (session) => {
    const { cart } = await once({ user, key, kind: "ADD", input }, session, async () => ({ cart: await appendSelection(user, input, session) }));
    return cartView(cart, user, session);
  });
}

/* ---------- Changes ---------- */

/** Changes a line. A change that makes it equal to another line joins the two, so nothing the customer chose gets lost. */
async function changeLine(cart, id, input, session) {
  let line = findLine(cart, id);
  const before = line.quantity, quantity = input.quantity ?? before;
  const newChoice = input.variantId !== undefined || input.addOns !== undefined;
  if (input.variantId !== undefined) line.configurationSku = input.variantId;
  if (input.addOns !== undefined) line.set({ addOns: input.addOns.map(({ addOnId, quantity: count }) => ({ code: addOnId, quantity: count })), addOnCodes: undefined });
  line.quantity = quantity;
  const twin = newChoice && cart.items.find((item) => item !== line && selectionKey(item) === selectionKey(line));
  if (twin) {
    if (twin.quantity + quantity > maxKitQuantity) {
      throw new AppError(422, "QUANTITY_LIMIT", `Your cart already has ${twin.quantity} of exactly this selection. Together they would pass the limit of ${maxKitQuantity} kits.`);
    }
    twin.quantity += quantity;
    line.deleteOne();
    line = twin;
  }
  const current = (await measureOwn(cart, session)).find((entry) => entry.id === line.id);
  if (newChoice) requireSeenProduct(input.productRevision, current);
  // Less of something that is short is always allowed. Everything else must be possible now.
  if (newChoice || quantity > before) requireOrderable(current);
  if (newChoice) accept(line, current);
  if (input.accept) {
    if (current.unitAmountMinor !== input.accept.unitAmountMinor || current.revision !== input.accept.revision) {
      throw new AppError(409, "CART_LINE_CHANGED", "This selection changed again. Review the current price.");
    }
    accept(line, current);
  }
}

/** Keeps a selection for later: the product goes to the wishlist together with the choice, and the line leaves the cart. */
async function setAside(cart, user, id, session) {
  const line = findLine(cart, id);
  const kit = await MealKit.findOne({ _id: line.mealKit, status: "published" }).select("name").session(session).lean();
  if (!kit) throw new AppError(404, "KIT_NOT_FOUND", "This meal kit is no longer offered, so it cannot be saved.");
  const filter = { user, mealKit: line.mealKit };
  if (!await Wishlist.exists(filter).session(session) && await Wishlist.countDocuments({ user }).session(session) >= maxWishes) {
    throw new AppError(422, "WISHLIST_LIMIT", `You can save up to ${maxWishes} meal kits.`);
  }
  await Wishlist.updateOne(filter, { $set: { name: kit.name, selection: { sku: line.configurationSku, addOns: lineAddOns(line) } }, $setOnInsert: filter }, { upsert: true, session });
  line.deleteOne();
}

export async function editCart(user, input, context = {}) {
  return cartTransaction(async (session) => {
    const cart = await activeCart(user, session);
    assertCartVersion(cart, input.version);
    if (input.operation === "change") await changeLine(cart, input.lineId, input, session);
    else if (input.operation === "remove") findLine(cart, input.lineId).deleteOne();
    else if (input.operation === "set-aside") await setAside(cart, user, input.lineId, session);
    else if (input.operation === "apply-coupon") {
      if (isEmptyCart(cart)) throw new AppError(422, "EMPTY_CART", "Add a meal kit before applying a coupon.");
      const lines = couponLines(await measureOwn(cart, session));
      const { problem, coupon } = await assessCoupon(await findCoupon({ code: input.code }, session), lines, { user, session, except: cart.$locals.hold?.redemption });
      if (problem) {
        context.refused?.(problem.reason);
        throw new AppError(422, "INVALID_COUPON", problem.message);
      }
      cart.coupon = coupon._id;
    } else if (cart) {
      cart.coupon = undefined;
      if (input.operation === "clear") {
        cart.items = [];
        cart.boxes = [];
      }
    }
    if (cart) await saveCart(cart, session);
    return cartView(cart, user, session);
  });
}

/* ---------- Bringing several selections in at once ---------- */

/** Keeps the older agreement when a price or the content moved since, so that the customer is asked to review it. */
function carryAgreement(line, selection, current) {
  const outdated = ({ seenUnitMinor, seenRevision }) => (Number.isInteger(seenUnitMinor) && seenUnitMinor !== current.unitAmountMinor) || (seenRevision && seenRevision !== current.revision);
  const agreed = outdated(line) ? line : outdated(selection) ? selection : null;
  if (!agreed) accept(line, current);
  else line.set({ seenUnitMinor: agreed.seenUnitMinor, seenRevision: agreed.seenRevision, seenAt: agreed.seenAt, name: current.kit.name });
  return Boolean(agreed);
}

/**
 * Adds selections to a cart in their order. What is in the cart already comes first and never changes
 * its choice. With `partial`, as many kits as possible are added. Without it, a selection comes in
 * completely or not at all, and the result says why.
 */
async function importSelections(cart, selections, session, { partial = false } = {}) {
  const { lines, pool } = await measureLines([...cart.items, ...selections], session, { credit: cart.$locals.hold?.stock });
  const byId = new Map(lines.map((line) => [line.id, line]));
  for (const line of cart.items) takeKits(pool, byId.get(String(line._id)).needs, line.quantity);
  return selections.map((selection) => {
    const current = byId.get(String(selection._id)), { quantity } = selection;
    const fixed = ["INSUFFICIENT_STOCK", undefined].includes(current.blocker?.code) ? null : current.blocker;
    const match = cart.items.find((item) => selectionKey(item) === selectionKey(selection));
    const room = match ? maxKitQuantity - match.quantity : cart.items.length < maxCartLines ? maxKitQuantity : 0;
    const possible = !fixed && current.needs.size ? Math.max(0, kitsPossible(pool, current.needs)) : 0;
    const added = partial ? Math.min(room, possible, quantity) : !fixed && quantity <= Math.min(room, possible) ? quantity : 0;
    let changed = false;
    if (added) {
      let line = match;
      if (line) line.quantity += added;
      else {
        cart.items.push({ mealKit: selection.mealKit, configurationSku: selection.configurationSku, addOns: lineAddOns(selection), quantity: added });
        line = cart.items.at(-1);
      }
      changed = carryAgreement(line, selection, current);
      takeKits(pool, current.needs, added);
    }
    const problem = added === quantity ? null : fixed ? { code: fixed.code, message: fixed.message }
      : quantity > room ? match ? { code: "QUANTITY_LIMIT", message: `Your cart already has ${match.quantity} of this selection. One selection can hold up to ${maxKitQuantity} kits.` } : { code: "CART_LIMIT", message: `Your cart can hold up to ${maxCartLines} selections.` }
        : { code: "INSUFFICIENT_STOCK", message: possible ? `Only ${possible} more ${possible === 1 ? "kit" : "kits"} of this selection can be prepared right now.` : "This selection cannot be prepared right now, together with what is in your cart." };
    return {
      name: selection.name ?? current.kit.name, requested: quantity, added, changed, problem,
      unitMinor: current.unitAmountMinor, recipeChanged: Boolean(selection.seenRevision && current.revision && selection.seenRevision !== current.revision),
    };
  });
}

/**
 * Moves a guest cart into the customer's cart. The whole request is one transaction with a receipt, so
 * sending it again returns the first answer. Rejected selections stay out and stay with the browser.
 */
export function mergeCart(user, input, key) {
  return cartTransaction(async (session) => {
    const { cart, results, replayed } = await once({ user, key, kind: "MERGE", input }, session, async () => {
      const target = await openCart(user, session);
      const outcomes = await importSelections(target, input.items.map((item) => ({
        ...toSelection(item), _id: new Types.ObjectId(), seenUnitMinor: item.acceptedUnitMinor, seenRevision: item.acceptedRevision,
      })), session);
      if (outcomes.some(({ added }) => added)) await saveCart(target, session);
      return {
        cart: target,
        results: outcomes.map(({ changed, problem, requested }, index) => ({ ref: input.items[index].ref, result: problem ? "rejected" : changed ? "changed" : "accepted", ...problem, quantity: requested })),
      };
    });
    return { results, replayed, cart: await cartView(cart, user, session) };
  });
}

/**
 * Puts what an earlier order held back into the cart, at today's prices and as far as it can be made
 * today. The order is only a reference: a new price or new ingredients wait for the customer's review
 * in the cart. No coupon comes along, nothing is ordered, and the same key adds nothing twice.
 */
export function reorderSelections(user, order, key) {
  return cartTransaction(async (session) => {
    const { cart, results, replayed } = await once({ user, key, kind: "REORDER", input: [order.orderNumber] }, session, async () => {
      const target = await openCart(user, session);
      const bought = order.toObject().items, alone = bought.filter(({ box }) => !box);
      const outcomes = await importSelections(target, alone.map(({ _id, mealKit, configurationSku, quantity, name, addOns, baseUnitAmountMinor, contentRevision }) => {
        const extras = addOns.map(({ code, quantity: count = 1, unitAmountMinor }) => ({ code, quantity: count, unitAmountMinor }));
        return {
          _id, mealKit, configurationSku, quantity, name, addOns: extras.map(({ code, quantity: count }) => ({ code, quantity: count })),
          seenUnitMinor: baseUnitAmountMinor + sumMinor(extras.map(({ unitAmountMinor, quantity: count }) => unitAmountMinor * count)),
          ...(contentRevision && { seenRevision: contentRevision }),
        };
      }), session, { partial: true });
      if (outcomes.some(({ added }) => added)) await saveCart(target, session);
      return {
        cart: target,
        results: [...outcomes, ...bought.filter(({ box }) => box).map(({ _id, name, quantity }) => ({
          name, requested: quantity, added: 0, changed: false, problem: { code: "BOX_MEAL", message: "This meal was part of a box. Build the box again to order it." }, box: _id,
        }))].map(({ name, requested, added, changed, problem, unitMinor, recipeChanged, box }, index) => {
          const item = box ? bought.find(({ _id }) => String(_id) === String(box)) : alone[index];
          const previousUnitMinor = item.baseUnitAmountMinor + sumMinor(item.addOns.map(({ unitAmountMinor, quantity: count = 1 }) => unitAmountMinor * count));
          return {
            ref: String(item._id), result: problem ? "rejected" : changed ? "changed" : "accepted", ...problem, quantity: requested,
            name, added, previousUnitMinor, ...(Number.isInteger(unitMinor) && { unitMinor }), recipeChanged,
          };
        }),
      };
    });
    return {
      added: results.reduce((sum, item) => sum + item.added, 0), replayed,
      items: results.map(({ name, quantity: requested, added, code, message, previousUnitMinor, unitMinor, recipeChanged }) => ({
        name, requested, added, ...(code && { code, message }), previousUnitMinor, ...(Number.isInteger(unitMinor) && { unitMinor }),
        priceChanged: Number.isInteger(unitMinor) && unitMinor !== previousUnitMinor, recipeChanged: Boolean(recipeChanged),
      })),
      cart: await cartView(cart, user, session),
    };
  });
}

/** Guest carts that the API itself kept before Phase 7. The cookie of such a cart still opens it once, at sign-in. */
export async function mergeStoredGuestCart(rawToken, user) {
  if (!rawToken) return null;
  return cartTransaction(async (session) => {
    const guest = await Cart.findOne({ guestTokenDigest: tokenDigest(rawToken), status: "active" }).session(session);
    if (!guest?.items.length) return null;
    const cart = await openCart(user, session);
    const results = await importSelections(cart, guest.items, session, { partial: true });
    const added = results.reduce((sum, item) => sum + item.added, 0);
    if (!cart.coupon && cart.items.length && guest.coupon) cart.coupon = guest.coupon;
    if (cart.isModified() && cart.items.length) await saveCart(cart, session);
    guest.status = "converted";
    await guest.save({ session });
    return { added, skipped: results.reduce((sum, item) => sum + item.requested - item.added, 0) };
  });
}

/* ---------- Amounts ---------- */

/** The sum of the lines that have a valid price. Lines that cannot be sold as chosen add nothing. */
export const subtotal = (lines) => sumMinor(lines.map(({ lineAmountMinor }) => lineAmountMinor ?? 0));

/** Box plans can leave coupons out. Those lines then count for nothing, also towards a minimum. */
export const couponLines = (lines) => lines.filter((line) => !line.couponExcluded);

export async function priceCoupon(cart, lines, user, session) {
  if (!cart?.coupon) return null;
  return assessCoupon(await findCoupon({ _id: cart.coupon }, session), couponLines(lines), { user, session, except: cart.$locals.hold?.redemption });
}

/** Everything a page needs to show a cart. Merchandise only: delivery and taxes are not known before the checkout. */
function describe(lines, promotion, boxes = []) {
  const subtotalMinor = subtotal(lines), { discountMinor = 0, shares } = promotion ?? {};
  const loose = lines.filter(({ box }) => !box);
  const open = [...loose.filter(({ state }) => state !== "VALID"), ...boxes.filter(({ issues }) => issues.length)];
  const issues = [
    ...(open.length ? [{ code: "ITEMS_NEED_ATTENTION", message: `${open.length} ${open.length === 1 ? "selection needs" : "selections need"} your attention before you can check out.` }] : []),
    ...(lines.length > maxOrderLines ? [{ code: "ORDER_TOO_LARGE", message: `One order can hold up to ${maxOrderLines} lines. Order the boxes separately.` }] : []),
    ...(lines.some(({ shared }) => shared) ? [{ code: "SHARED_INGREDIENTS", message: "Some meals in your cart use the same ingredients, and there is not enough for all of them together." }] : []),
    ...(promotion?.problem ? [{ code: "COUPON_REJECTED", message: promotion.problem.message }] : []),
  ];
  return {
    items: loose.map((line) => ({ ...publicLine(line), discountMinor: shares?.get(line.id) ?? 0 })),
    ...(boxes.length && { boxes: boxes.map((box) => boxView(box, shares)) }),
    pricing: { currency: "INR", subtotalMinor, discountMinor, totalMinor: subtotalMinor - discountMinor },
    coupon: promotion ? { ...(promotion.code && { code: promotion.code }), applied: !promotion.problem, ...promotion.problem } : null,
    issues, canCheckout: lines.length > 0 && !issues.length, checkedAt: new Date(),
  };
}

/** A box as the cart shows it: one thing with one price, and the meals in it. */
const boxView = ({ ref, box, price, meals, issues, lines }, shares) => ({
  id: ref, planId: String(box.plan?.plan ?? box.chosen?.plan), planName: box.plan?.name ?? "A box that left the menu", menuId: String(box.menu?.menu ?? box.chosen?.menu),
  ...(box.menu && { week: { title: box.menu.title, startDate: box.menu.startDate, endDate: box.menu.endDate, selectionDeadline: box.menu.selectionDeadline } }),
  servings: box.servings, meals: meals.map(({ revision, ...meal }) => meal),
  totalMinor: price?.totalMinor ?? null, ...(price && { surchargeMinor: price.surchargeMinor, addOnsMinor: price.addOnsMinor }),
  discountMinor: lines.reduce((sum, line) => sum + (shares?.get(line.id) ?? 0), 0), issues: issues.map(({ code, message }) => ({ code, message })),
});

export async function cartView(cart, user, session) {
  const { lines, boxes } = await measureOwnBasket(cart, session);
  const hold = cart?.$locals.hold;
  return {
    version: cart?.version ?? 0, ...describe(lines, await priceCoupon(cart, lines, user, session), boxes),
    // A change to this cart ends the prepared checkout, so the page can say so beforehand.
    checkout: hold ? { id: hold.id, expiresAt: hold.expiresAt } : null,
  };
}

/** Checks and prices a cart that lives in the browser. It writes nothing and reserves nothing. */
export async function previewCart({ items, couponCode }, user, context = {}) {
  const lines = await measureCart(items.map((item) => ({ ...toSelection(item), _id: item.ref, seenUnitMinor: item.acceptedUnitMinor, seenRevision: item.acceptedRevision })));
  if (!couponCode) return describe(lines, null);
  const promotion = await assessCoupon(await findCoupon({ code: couponCode }), lines, { user });
  if (promotion.problem) context.refused?.(promotion.problem.reason);
  return describe(lines, { ...promotion, code: couponCode });
}

/* ---------- Boxes ---------- */

/**
 * Puts a whole box into the cart, or replaces one. The box is checked as a whole under the current
 * plan and menu, so no sequence of changes can leave a box that the plan does not allow.
 */
async function writeBox(cart, user, { planId, menuId, servings, meals, boxId }, session) {
  const { plan, menu } = await choiceContext({ planId, menuId }, new Date(), session);
  const replaced = boxId && findBox(cart, boxId);
  if (!replaced && cart.boxes.length >= maxCartBoxes) throw new AppError(422, "CART_LIMIT", `Your cart can hold up to ${maxCartBoxes} boxes.`);
  const chosen = toMeals(meals);
  const others = cart.boxes.filter((box) => String(box._id) !== String(boxId));
  const { boxes: results, lines } = await measureBasket({
    items: cart.items, boxes: [...await cartBoxes(others, session), { ref: "new", plan, menu, servings, meals: chosen }],
  }, session, { credit: cart.$locals.hold?.stock, until: neededUntil(menu) });
  const result = results.at(-1);
  if (result.issues.length || !result.price) {
    const [first] = result.issues;
    throw new AppError(422, "INVALID_BOX", first?.message ?? "This box is not possible.", result.issues.map(({ code, productId, message }) => ({ field: productId ? `body.meals.${productId}` : "body.meals", message, code })));
  }
  if (lines.length > maxOrderLines) throw new AppError(422, "CART_LIMIT", `One order can hold up to ${maxOrderLines} lines. Order what is in your cart first.`);
  const entry = {
    plan: plan.plan, planVersion: plan.version, menu: menu.menu, menuVersion: menu.version, servings, seenTotalMinor: result.price.totalMinor, seenAt: new Date(),
    meals: chosen.map((meal, index) => ({ ...meal, seenRevision: result.meals[index].revision, name: result.meals[index].name })),
  };
  if (replaced) replaced.set(entry);
  else cart.boxes.push(entry);
}

function findBox(cart, id) {
  const box = cart?.boxes.id(id);
  if (!box) throw new AppError(404, "CART_BOX_NOT_FOUND", "This box is no longer in your cart.");
  return box;
}

export function addBox(user, input, key) {
  return cartTransaction(async (session) => {
    const { cart } = await once({ user, key, kind: "BOX", input }, session, async () => {
      const target = await openCart(user, session);
      await writeBox(target, user, input, session);
      await saveCart(target, session);
      return { cart: target };
    });
    return cartView(cart, user, session);
  });
}

/** Replaces, accepts the present price of, or removes a box. `version` is the cart that the customer saw. */
export function editBox(user, boxId, { version, operation, ...input }) {
  return cartTransaction(async (session) => {
    const cart = await activeCart(user, session);
    assertCartVersion(cart, version);
    const box = findBox(cart, boxId);
    if (operation === "remove") box.deleteOne();
    else if (operation === "replace") await writeBox(cart, user, { ...input, boxId }, session);
    else {
      const [result] = (await measureBasket({ boxes: await cartBoxes([box], session) }, session, { credit: cart.$locals.hold?.stock })).boxes;
      if (!result.price || result.price.totalMinor !== input.totalMinor) throw new AppError(409, "CART_LINE_CHANGED", "This box changed again. Review the current price.");
      box.seenTotalMinor = result.price.totalMinor;
      box.meals.forEach((meal, index) => { meal.seenRevision = result.meals[index].revision; });
    }
    await saveCart(cart, session);
    return cartView(cart, user, session);
  });
}
