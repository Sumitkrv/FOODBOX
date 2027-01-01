import { createContext, useContext, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth-context";
import { ApiError, privateWrite } from "@/lib/auth-client";
import { mergeGuestItems, previewCart, readCart, requirePossible } from "@/lib/cart-api";
import {
  addChoice, agree, changeChoice, dropRejected, emptyGuestCart, finishMerge, hasMergeWork, mergeSummary, newKey, pendingFor, previewRequest, rejectedFor, removeChoice, startMerge,
  uncheckedLine, undoMerge,
} from "@/lib/guest-cart";
import { guestCartStore } from "@/lib/guest-cart-store";
import { wishKeys } from "@/lib/wish-intent";

/*
 * The only place that knows what is in the cart. A guest cart lives in this browser and is priced by
 * the API. A customer's cart lives in the database and only its last answer is kept in memory, apart
 * for each person. Pages use the same functions for both.
 */
const CartContext = createContext(undefined);
const nothing = { version: 0, items: [], boxes: [], coupon: null, issues: [], canCheckout: false, pricing: { currency: "INR", subtotalMinor: 0, discountMinor: 0, totalMinor: 0 } };
const cartKey = (scope, body = null) => ["private", scope, "cart", body && JSON.stringify(body)];
const quantityDelay = 400;
const otherTabs = typeof BroadcastChannel === "function" ? new BroadcastChannel("foodbox-cart") : null;
const canRepeat = ({ status, code }) => status === 0 || status >= 500 || code === "CART_CHANGED" || code === "RATE_LIMITED";
// One tab at a time brings the guest cart into the account. The request key covers browsers without locks.
const alone = (work) => globalThis.navigator?.locks ? navigator.locks.request("foodbox-cart-merge", work) : work();

export function CartProvider({ children }) {
  const { user, status, restore, cartMerge } = useAuth();
  const client = useQueryClient();
  const scope = user?.id ?? (status === "anonymous" ? "guest" : null);
  const isGuest = scope === "guest";
  const { cart: guest, recovered, saved } = useSyncExternalStore(guestCartStore.subscribe, guestCartStore.read);
  const [openFor, setOpenFor] = useState(null);
  const [writes, setWrites] = useState(0);
  const [drafts, setDrafts] = useState({ scope: null, values: {} });
  const [failed, setFailed] = useState(null);
  const [merge, setMerge] = useState(null);
  const present = useRef(null);
  const queue = useRef(Promise.resolve());
  const typed = useRef(new Map());
  const lastAdd = useRef({});
  const lastReorder = useRef({});

  const mergeState = merge?.scope === scope ? merge : null;
  const merging = Boolean(user) && hasMergeWork(guest, scope) && !mergeState?.error;
  const body = isGuest ? previewRequest(guest) : null;
  const query = useQuery({
    queryKey: cartKey(scope, body),
    queryFn: ({ signal }) => isGuest ? previewCart(body, signal) : readCart(signal),
    enabled: Boolean(scope) && !merging && (!isGuest || Boolean(body)),
    staleTime: 5_000, gcTime: 60_000, refetchOnWindowFocus: "always",
    // Only an earlier answer about the same person's cart may stay visible while the next one loads.
    placeholderData: (previous, before) => before?.queryKey[1] === scope ? previous : undefined,
  });

  // When the person changes, nothing of the one before stays in memory or on its way to the API.
  useEffect(() => {
    present.current = scope;
    const waiting = typed.current;
    return () => {
      present.current = null;
      for (const { timer } of waiting.values()) clearTimeout(timer);
      waiting.clear();
      if (scope) client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] === "private" && queryKey[1] === scope });
    };
  }, [scope, client]);

  useEffect(() => {
    if (!user) return;
    const refresh = () => void client.invalidateQueries({ queryKey: cartKey(user.id) });
    otherTabs?.addEventListener("message", refresh);
    return () => otherTabs?.removeEventListener("message", refresh);
  }, [user, client]);

  /* ---------- Changes, one after the other ---------- */

  function enqueue(work) {
    const run = queue.current.then(() => {
      if (!scope || present.current !== scope) throw new ApiError(503, "CART_UNAVAILABLE", "Your cart is still loading. Try again.");
      return work();
    });
    queue.current = run.catch(() => {});
    setWrites((count) => count + 1);
    return run.finally(() => setWrites((count) => count - 1));
  }

  async function write(path, method, input, { select = (result) => result, versioned = false, idempotencyKey } = {}) {
    const queryKey = cartKey(scope);
    try {
      const version = versioned ? (client.getQueryData(queryKey) ?? await client.fetchQuery({ queryKey, queryFn: ({ signal }) => readCart(signal) })).version : undefined;
      // An older answer that is still on its way must not replace the newer one.
      await client.cancelQueries({ queryKey });
      const result = await privateWrite(path, method, { ...input, ...(versioned && { version }) }, { idempotencyKey });
      if (present.current === scope) client.setQueryData(queryKey, select(result));
      otherTabs?.postMessage("changed");
      return result;
    } catch (error) {
      if (present.current === scope) await client.invalidateQueries({ queryKey });
      throw error;
    }
  }

  /** Checks a changed guest cart with the API first and saves it only when the changed line is possible. */
  async function writeGuest(change, { must = true, chosen = true } = {}) {
    const before = guestCartStore.read().cart, planned = change(before);
    const view = await previewCart(previewRequest(planned.cart));
    const line = view.items.find(({ id }) => id === planned.ref);
    if (must) requirePossible(line);
    const cart = guestCartStore.update((latest) => {
      const { cart: next, ref } = latest === before ? planned : change(latest);
      return chosen ? agree(next, ref, line) : next;
    });
    if (present.current === scope) client.setQueryData(cartKey(scope, previewRequest(cart)), view);
  }

  /** For the cart itself: a failure stays visible there, with a way to repeat the same action. */
  async function attempt(work) {
    setFailed(null);
    try {
      await work();
      return true;
    } catch (error) {
      if (present.current === scope) setFailed({ scope, error, retry: canRepeat(error) ? () => attempt(work) : null });
      return false;
    }
  }

  // `addOns` is a list of { addOnId, quantity } per kit.
  function addItem(kit, { variantId, quantity = 1, addOns = [], productRevision }, { open = true } = {}) {
    const choice = { productId: kit.id, variantId, addOns, quantity };
    return enqueue(async () => {
      if (isGuest) await writeGuest((cart) => addChoice(cart, { ...choice, name: kit.name }));
      else {
        // After a lost answer the same choice keeps its key, so it cannot be added twice.
        const input = { ...choice, ...(productRevision && { productRevision }) }, request = JSON.stringify([scope, input]);
        if (lastAdd.current.request !== request) lastAdd.current = { request, key: newKey() };
        try {
          await write("/cart/items", "POST", input, { idempotencyKey: lastAdd.current.key });
          lastAdd.current = {};
        } catch (error) {
          if (error.status !== 0 && error.status < 500) lastAdd.current = {};
          throw error;
        }
      }
      if (open && present.current === scope) setOpenFor(scope);
    });
  }

  /** `raises` says that more kits are asked for, which must be possible now. */
  function changeItem(id, { productRevision, ...input }, raises = true) {
    const chosen = input.variantId !== undefined || input.addOns !== undefined;
    return enqueue(() => isGuest ? writeGuest((cart) => changeChoice(cart, id, input), { must: chosen || raises, chosen })
      : write(`/cart/items/${id}`, "PATCH", { ...input, ...(chosen && productRevision && { productRevision }) }, { versioned: true }));
  }

  /* ---------- Quantities, shown at once and sent after a short pause ---------- */

  const showDrafts = () => setDrafts({ scope, values: Object.fromEntries([...typed.current].map(([id, { quantity }]) => [id, quantity])) });

  function setQuantity(id, quantity) {
    const line = items.find((item) => item.id === id);
    const entry = { quantity, from: typed.current.get(id)?.from ?? line.quantity };
    clearTimeout(typed.current.get(id)?.timer);
    entry.timer = setTimeout(async () => {
      await attempt(() => changeItem(id, { quantity }, quantity > entry.from));
      // A newer number may have been chosen in the meantime. Then that one stays.
      if (typed.current.get(id) !== entry) return;
      typed.current.delete(id);
      showDrafts();
    }, quantityDelay);
    typed.current.set(id, entry);
    showDrafts();
  }

  /* ---------- The guest cart after signing in ---------- */

  async function bringGuestCart() {
    setMerge({ scope });
    try {
      const summary = await enqueue(() => alone(async () => {
        const { coupon, ...cart } = guestCartStore.update((latest) => startMerge(latest, scope));
        const pending = pendingFor(cart, scope);
        if (!pending) return "";
        let reply;
        try {
          reply = await mergeGuestItems(pending);
        } catch (error) {
          if ([401, 403].includes(error.status)) guestCartStore.update((latest) => undoMerge(latest, scope));
          if ([409, 422].includes(error.status)) guestCartStore.update((latest) => finishMerge(latest, scope, []));
          throw error;
        }
        guestCartStore.update((latest) => ({ ...finishMerge(latest, scope, reply.results), coupon: null }));
        if (present.current === scope) client.setQueryData(cartKey(scope), reply.cart);
        const problem = coupon && !reply.cart.coupon && reply.cart.items.length
          ? await write("/cart/coupon", "POST", { code: coupon }, { versioned: true }).then(() => "", ({ message }) => `The coupon ${coupon} was not applied: ${message}`) : "";
        otherTabs?.postMessage("changed");
        return [mergeSummary(reply.results), problem].filter(Boolean).join(" ");
      }));
      setMerge({ scope, summary });
    } catch (error) {
      setMerge({ scope, error });
    }
  }
  const onMergeWork = useEffectEvent(() => void bringGuestCart());
  useEffect(() => {
    if (!merging) return;
    let active = true;
    queueMicrotask(() => { if (active) onMergeWork(); });
    return () => { active = false; };
  }, [merging, scope]);

  /* ---------- What the pages see ---------- */

  const view = query.data ?? nothing;
  const answered = new Map(view.items.map((line) => [line.id, line]));
  const lines = !isGuest ? view.items : guest.items.map((item) => {
    const line = answered.get(item.ref);
    return line ? { ...line, quantity: item.quantity } : uncheckedLine(item);
  });
  const waiting = drafts.scope === scope ? drafts.values : {};
  const items = lines.map((line) => waiting[line.id] === undefined ? line : { ...line, quantity: waiting[line.id] });
  const boxes = !isGuest && Array.isArray(view.boxes) ? view.boxes : [];
  const boxMealCount = boxes.reduce((sum, box) => sum + (box.meals ?? []).reduce((n, m) => n + m.quantity, 0), 0);
  const updating = writes > 0 || query.isPlaceholderData || Object.keys(waiting).length > 0;
  const priced = Boolean(query.data) || (isGuest && !guest.items.length);
  const reload = () => scope ? void query.refetch() : void restore();

  function setIsOpen(value) {
    setOpenFor(value ? scope ?? "checking" : null);
    if (value && scope && !updating && query.isEnabled) void query.refetch();
  }

  const value = {
    ...view, items, boxes, isGuest, updating, priced, busy: writes > 0, error: query.error, canCheckout: view.canCheckout && priced && !updating,
    loading: status === "loading" || Boolean(scope) && (merging || (!isGuest && query.isPending && !query.error)),
    authUnavailable: status === "unavailable", mergeSkipped: cartMerge?.skipped ?? 0,
    itemCount: items.reduce((count, { quantity }) => count + quantity, 0) + boxMealCount,
    isOpen: openFor !== null && (openFor === scope || openFor === "checking"), setIsOpen, reload,

    addItem, changeItem, setQuantity,
    addBox: (input, { open = true } = {}) => enqueue(async () => {
      const request = JSON.stringify([scope, "BOX", input]);
      if (lastAdd.current.request !== request) lastAdd.current = { request, key: newKey() };
      try {
        await write("/cart/boxes", "POST", input, { idempotencyKey: lastAdd.current.key });
        lastAdd.current = {};
      } catch (error) {
        if (error.status !== 0 && error.status < 500) lastAdd.current = {};
        throw error;
      }
      if (open && present.current === scope) setOpenFor(scope);
    }),
    acceptBox: (box) => attempt(() => enqueue(() => write(`/cart/boxes/${box.id}`, "PATCH", { operation: "accept", totalMinor: box.totalMinor }, { versioned: true }))),
    removeBox: (id) => attempt(() => enqueue(() => write(`/cart/boxes/${id}`, "DELETE", {}, { versioned: true }))),
    removeItem: (id) => attempt(() => enqueue(() => isGuest ? guestCartStore.update((cart) => removeChoice(cart, id)) : write(`/cart/items/${id}`, "DELETE", {}, { versioned: true }))),
    clearCart: () => attempt(() => enqueue(() => isGuest ? guestCartStore.update((cart) => ({ ...cart, items: emptyGuestCart.items, coupon: null })) : write("/cart", "DELETE", {}, { versioned: true }))),
    acceptItem: (line) => attempt(() => enqueue(() => isGuest ? guestCartStore.update((cart) => agree(cart, line.id, line))
      : write(`/cart/items/${line.id}`, "PATCH", { accept: { unitAmountMinor: line.unitAmountMinor, revision: line.revision } }, { versioned: true }))),
    saveForLater: (line) => attempt(() => enqueue(async () => {
      await write(`/cart/items/${line.id}/save`, "POST", {}, { versioned: true });
      void client.invalidateQueries(wishKeys(scope));
    })),

    applyCoupon: (code) => enqueue(async () => {
      if (!isGuest) return write("/cart/coupon", "POST", { code }, { versioned: true });
      const next = { ...guestCartStore.read().cart, coupon: code.trim().toUpperCase() };
      const answer = await previewCart(previewRequest(next));
      if (!answer.coupon.applied) throw new ApiError(422, "INVALID_COUPON", answer.coupon.message);
      const cart = guestCartStore.update((latest) => ({ ...latest, coupon: next.coupon }));
      client.setQueryData(cartKey(scope, previewRequest(cart)), answer);
    }),
    removeCoupon: () => enqueue(() => isGuest ? guestCartStore.update((cart) => ({ ...cart, coupon: null })) : write("/cart/coupon", "DELETE", {}, { versioned: true })),

    moveWish: (id, choice) => enqueue(async () => {
      await write(`/wishlist/items/${id}/move`, "POST", choice);
      void client.invalidateQueries(wishKeys(scope));
      if (present.current === scope) setOpenFor(scope);
    }),
    reorder: (number) => enqueue(async () => {
      // After a lost answer the same request keeps its key, so nothing is added twice.
      if (lastReorder.current.number !== number) lastReorder.current = { number, key: newKey() };
      try {
        const result = await write(`/orders/${number}/reorder`, "POST", {}, { select: (reply) => reply.cart, idempotencyKey: lastReorder.current.key });
        lastReorder.current = {};
        return result;
      } catch (error) {
        if (error.status !== 0 && error.status < 500) lastReorder.current = {};
        throw error;
      }
    }),

    failure: failed?.scope === scope ? failed : null, dismissFailure: () => setFailed(null),
    mergeError: mergeState?.error ?? null, retryMerge: () => setMerge(null),
    notice: mergeState?.summary ?? "", dismissNotice: () => setMerge(null),
    unreadable: recovered, dismissUnreadable: guestCartStore.dismissRecovery, keptOnDevice: !isGuest || saved,
    rejected: user ? rejectedFor(guest, scope) : [], pending: user && mergeState?.error ? pendingFor(guest, scope)?.items ?? [] : [],
    dropRejected: (ref) => guestCartStore.update((cart) => dropRejected(cart, scope, ref)),
    retryRejected: (item) => attempt(async () => {
      await addItem({ id: item.productId, name: item.name }, { variantId: item.variantId, quantity: item.quantity, addOns: item.addOns.map(({ addOnId, quantity }) => ({ addOnId, quantity })) }, { open: false });
      guestCartStore.update((cart) => dropRejected(cart, scope, item.ref));
    }),
  };
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) throw new Error("useCart must be used within CartProvider");
  return context;
}
