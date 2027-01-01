/*
 * The cart of a visitor who is not signed in, as one document in this browser. Everything here is a
 * pure function: the store in guest-cart-store.js saves the result. The document holds choices and
 * the price that was agreed to, but no account data, address, or token. Names are only a reminder
 * for when the API cannot be reached. Every price that counts comes from the API.
 */
export const guestCartKey = "foodbox-cart";
export const guestCartBackupKey = "foodbox-cart-unreadable";
export const guestCartVersion = 1;
export const maxLines = 50;
export const maxKits = 25;
// The API reports higher numbers per line. Above this, a saved number is damage and not a wish.
const maxStored = 999;

export const emptyGuestCart = Object.freeze({ version: guestCartVersion, items: Object.freeze([]), coupon: null, held: Object.freeze({}) });

/** A random value that stands for one request, so that the API can recognise a repeat. */
export function newKey() {
  if (globalThis.crypto.randomUUID) return crypto.randomUUID();
  // Browsers offer randomUUID only on HTTPS and localhost.
  return [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/* ---------- Identity ---------- */

/** The same product, size, and extras in any order are one line. The API uses the same rule. */
export const choiceKey = ({ productId, variantId, addOns = [] }) => [productId, variantId, ...addOns.map(({ addOnId, quantity }) => `${addOnId}*${quantity}`).sort()].join("|");

/* ---------- Reading what an earlier visit left ---------- */

const text = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
const count = (value, max) => Number.isInteger(value) && value >= 1 && value <= max ? value : undefined;
const amount = (value) => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const without = (entries) => Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== undefined));

/** One stored line, or null when it does not say what was chosen. Details that are missing are left out. */
function readItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  const extras = Array.isArray(item.addOns) ? item.addOns.map((addOn) => {
    // A plain list of extras meant one of each.
    const { addOnId, quantity = 1, name } = typeof addOn === "string" ? { addOnId: addOn } : addOn ?? {};
    return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(addOnId ?? "") && addOnId.length <= 80 && count(quantity, 99) ? without({ addOnId, quantity, name: text(name, 120) }) : null;
  }) : item.addOns === undefined ? [] : [null];
  const quantity = count(item.quantity ?? 1, maxStored);
  const valid = /^[a-f0-9]{24}$/.test(item.productId ?? "") && /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(item.variantId ?? "") && item.variantId.length <= 100 && quantity;
  // A line that lost one of its extras would be a different meal, so it counts as unreadable as a whole.
  if (!valid || extras.length > 25 || extras.includes(null) || new Set(extras.map(({ addOnId }) => addOnId)).size !== extras.length) return null;
  return without({
    ref: /^[A-Za-z0-9_-]{1,64}$/.test(item.ref ?? "") ? item.ref : newKey(), productId: item.productId, variantId: item.variantId, addOns: extras, quantity,
    acceptedUnitMinor: amount(item.acceptedUnitMinor), acceptedRevision: /^[a-f0-9]{16}$/.test(item.acceptedRevision ?? "") ? item.acceptedRevision : undefined,
    name: text(item.name, 120), label: text(item.label, 80), servings: count(item.servings, 99),
  });
}

function readItems(list) {
  const items = [];
  let damaged = !Array.isArray(list);
  for (const entry of Array.isArray(list) ? list : []) {
    const item = readItem(entry);
    const same = item && items.find((other) => choiceKey(other) === choiceKey(item));
    if (!item || (!same && items.length >= maxLines)) damaged = true;
    else if (same) same.quantity = Math.min(maxStored, same.quantity + item.quantity);
    else items.push(items.some(({ ref }) => ref === item.ref) ? { ...item, ref: newKey() } : item);
  }
  return { items, damaged };
}

function readHeld(held) {
  if (held === undefined) return { held: {}, damaged: false };
  if (!held || typeof held !== "object" || Array.isArray(held)) return { held: {}, damaged: true };
  let damaged = false;
  const entries = Object.entries(held).flatMap(([user, entry]) => {
    const pending = entry?.pending ? { ...readItems(entry.pending.items), key: entry.pending.key } : null;
    const rejected = (Array.isArray(entry?.rejected) ? entry.rejected : []).flatMap((item) => {
      const valid = readItem(item);
      if (!valid) damaged = true;
      return valid ? [{ ...valid, message: text(item.message, 300) ?? "It could not be added." }] : [];
    });
    // A request that changed must not use the old key, because the API would refuse it as a different one.
    const key = /^[A-Za-z0-9_-]{16,100}$/.test(pending?.key ?? "") && !pending.damaged ? pending.key : newKey();
    if (pending?.damaged) damaged = true;
    return pending?.items.length || rejected.length ? [[user, { pending: pending?.items.length ? { key, items: pending.items } : null, rejected }]] : [];
  });
  return { held: Object.fromEntries(entries), damaged };
}

/**
 * Reads the stored document field by field, so that an older or newer version of the website loses as
 * little as possible. `damaged` says that something could not be read. The store then keeps a copy.
 */
export function readGuestCart(raw) {
  if (raw === null || raw === undefined) return { cart: emptyGuestCart, damaged: false };
  let stored;
  try {
    stored = JSON.parse(raw);
  } catch {
    return { cart: emptyGuestCart, damaged: true };
  }
  // The first drafts of this format were a plain list of lines.
  if (Array.isArray(stored)) stored = { items: stored };
  if (!stored || typeof stored !== "object") return { cart: emptyGuestCart, damaged: true };
  const { items, damaged } = readItems(stored.items ?? []);
  const held = readHeld(stored.held);
  const coupon = typeof stored.coupon === "string" && /^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(stored.coupon) ? stored.coupon : null;
  return { cart: { version: guestCartVersion, items, coupon, held: held.held }, damaged: damaged || held.damaged };
}

/* ---------- Changes ---------- */

export class GuestCartError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function withQuantity(item, quantity) {
  if (quantity > maxKits) throw new GuestCartError("QUANTITY_LIMIT", `One selection can hold up to ${maxKits} kits. Your cart would have ${quantity}.`);
  return { ...item, quantity };
}

/** Adds a choice, or raises the line that is the same. Returns the new cart and the line it is about. */
export function addChoice(cart, choice) {
  const same = cart.items.find((item) => choiceKey(item) === choiceKey(choice));
  if (same) return { cart: { ...cart, items: cart.items.map((item) => item === same ? { ...withQuantity(item, item.quantity + choice.quantity), ...unagreed } : item) }, ref: same.ref };
  if (cart.items.length >= maxLines) throw new GuestCartError("CART_LIMIT", `Your cart can hold up to ${maxLines} selections.`);
  const item = { ...choice, ref: newKey() };
  return { cart: { ...cart, items: [...cart.items, withQuantity(item, choice.quantity)] }, ref: item.ref };
}
// Without these two, the API compares with nothing. The answer then brings the values that were shown.
const unagreed = { acceptedUnitMinor: undefined, acceptedRevision: undefined };

/** Changes a line. A change that makes it equal to another line joins the two. */
export function changeChoice(cart, ref, { quantity, ...choice }) {
  const line = cart.items.find((item) => item.ref === ref);
  if (!line) throw new GuestCartError("CART_LINE_NOT_FOUND", "This selection is no longer in your cart.");
  const chosen = choice.variantId !== undefined || choice.addOns !== undefined;
  const next = { ...line, ...without(choice), ...(chosen && unagreed), quantity: quantity ?? line.quantity };
  const twin = chosen && cart.items.find((item) => item !== line && choiceKey(item) === choiceKey(next));
  if (!twin) return { cart: { ...cart, items: cart.items.map((item) => item === line ? withQuantity(next, next.quantity) : item) }, ref, chosen };
  const joined = { ...withQuantity(twin, twin.quantity + next.quantity), ...unagreed };
  return { cart: { ...cart, items: cart.items.filter((item) => item !== line).map((item) => item === twin ? joined : item) }, ref: twin.ref, chosen };
}

export const removeChoice = (cart, ref) => {
  const items = cart.items.filter((item) => item.ref !== ref);
  return { ...cart, items, coupon: items.length ? cart.coupon : null };
};

/** Notes the price and the content that the customer has just seen and agreed to. */
export const agree = (cart, ref, line) => ({
  ...cart, items: cart.items.map((item) => item.ref === ref ? { ...item, ...without({
    acceptedUnitMinor: line.unitAmountMinor ?? undefined, acceptedRevision: line.revision ?? undefined, name: line.kit.name, label: line.label, servings: line.servings,
  }) } : item),
});

/* ---------- Requests ---------- */

export const requestItems = (items) => items.map(({ ref, productId, variantId, addOns, quantity, acceptedUnitMinor, acceptedRevision }) => without({
  ref, productId, variantId, addOns: addOns.map(({ addOnId, quantity: each }) => ({ addOnId, quantity: each })), quantity, acceptedUnitMinor, acceptedRevision,
}));
/** The body of a preview, or null for an empty cart, which needs no answer. */
export const previewRequest = ({ items, coupon }) => items.length ? { items: requestItems(items), ...(coupon && { couponCode: coupon }) } : null;

/** A line before the API has answered: what was chosen, and no price. */
export const uncheckedLine = ({ ref, productId, variantId, addOns, quantity, name, label, servings }) => ({
  id: ref, kit: { id: productId, name: name ?? "Meal kit" }, sku: variantId, label, servings, quantity,
  addOns: [], missingAddOns: addOns.map(({ addOnId, quantity: each, name: extra }) => ({ code: addOnId, quantity: each, name: extra })),
  baseUnitAmountMinor: null, unitAmountMinor: null, lineAmountMinor: null, discountMinor: 0, maxQuantity: maxKits, revision: null, state: "UNCHECKED", issues: [],
});

/* ---------- Moving into an account ---------- */

/*
 * `held` keeps what belongs to one account until it is settled. `pending` is a request that was sent,
 * with its key, and stays the same until the API has answered. `rejected` could not be added. The
 * next person who signs in on this computer never gets either of them.
 */
const holding = (cart, user) => cart.held[user] ?? { pending: null, rejected: [] };
function hold(cart, user, change) {
  const { [user]: before = { pending: null, rejected: [] }, ...others } = cart.held;
  const entry = { ...before, ...change };
  return { ...cart, held: entry.pending || entry.rejected.length ? { ...others, [user]: entry } : others };
}

export const pendingFor = (cart, user) => holding(cart, user).pending;
export const rejectedFor = (cart, user) => holding(cart, user).rejected;
export const hasMergeWork = (cart, user) => cart.items.length > 0 || Boolean(pendingFor(cart, user));

/** Sets the guest lines aside for one request. An unfinished request goes first and keeps its key. */
export function startMerge(cart, user) {
  if (pendingFor(cart, user) || !cart.items.length) return cart;
  return hold({ ...cart, items: [] }, user, { pending: { key: newKey(), items: cart.items } });
}

/** The API refused the request before it did anything, so the lines are guest lines again. */
export function undoMerge(cart, user) {
  const pending = pendingFor(cart, user);
  if (!pending) return cart;
  const { items } = readItems([...pending.items, ...cart.items]);
  return hold({ ...cart, items }, user, { pending: null });
}

/** Takes over the answer. Only now do the lines leave this browser, and the refused ones stay with their reason. */
export function finishMerge(cart, user, results) {
  const { pending, rejected } = holding(cart, user);
  if (!pending) return cart;
  const outcome = new Map(results.map((result) => [result.ref, result]));
  const kept = pending.items.flatMap((item) => {
    const { result, message } = outcome.get(item.ref) ?? { result: "rejected" };
    return result === "rejected" ? [{ ...item, message: message ?? "It could not be added." }] : [];
  });
  return hold(cart, user, { pending: null, rejected: [...rejected, ...kept] });
}

export const dropRejected = (cart, user, ref) => hold(cart, user, { rejected: rejectedFor(cart, user).filter((item) => item.ref !== ref) });

/** One sentence about a finished merge, or nothing when there is nothing to say. */
export function mergeSummary(results) {
  const counted = (list, one, many) => `${list.length} ${list.length === 1 ? one : many}`;
  const added = results.filter(({ result }) => result !== "rejected"), changed = results.filter(({ result }) => result === "changed"), rejected = results.filter(({ result }) => result === "rejected");
  return [
    added.length && `${counted(added, "selection from this device is", "selections from this device are")} now in your cart.`,
    changed.length && `${counted(changed, "of them needs", "of them need")} a look, because the price or the content changed.`,
    rejected.length && `${counted(rejected, "selection", "selections")} could not be added.`,
  ].filter(Boolean).join(" ");
}
