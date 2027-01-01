import { emptyGuestCart, guestCartBackupKey, guestCartKey, readGuestCart } from "./guest-cart.js";

/*
 * Keeps the guest cart in localStorage, where a refresh and every tab find it. A browser that refuses
 * to store anything still gets a working cart for this visit.
 */
const listeners = new Set();
let snapshot = { cart: emptyGuestCart, recovered: false, saved: true };
let lastRaw;

function readRaw() {
  try {
    return localStorage.getItem(guestCartKey);
  } catch {
    return undefined;
  }
}

function load() {
  const raw = readRaw();
  if (raw === undefined || raw === lastRaw) return snapshot;
  lastRaw = raw;
  const { cart, damaged } = readGuestCart(raw);
  if (damaged) {
    try {
      // What could not be read is put aside instead of being overwritten by the next change.
      localStorage.setItem(guestCartBackupKey, raw);
    } catch { /* The readable part still works. */ }
  }
  snapshot = { cart, recovered: damaged || snapshot.recovered, saved: true };
  return snapshot;
}

const tell = () => listeners.forEach((listener) => listener());

function onStorage(event) {
  if (event.key !== guestCartKey && event.key !== null) return;
  const before = snapshot;
  if (load() !== before) tell();
}

export const guestCartStore = {
  subscribe(listener) {
    if (!listeners.size) window.addEventListener("storage", onStorage);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) window.removeEventListener("storage", onStorage);
    };
  },
  /** The same object until something changes. */
  read: () => lastRaw === undefined ? load() : snapshot,
  /** Works on what is stored now, so a change from another tab is not lost. */
  update(change) {
    const { cart } = load(), next = change(cart);
    if (next === cart) return cart;
    const raw = JSON.stringify(next);
    let saved = true;
    try {
      localStorage.setItem(guestCartKey, raw);
      lastRaw = raw;
    } catch {
      saved = false;
    }
    snapshot = { ...snapshot, cart: next, saved };
    tell();
    return next;
  },
  dismissRecovery() {
    snapshot = { ...snapshot, recovered: false };
    tell();
  },
};
