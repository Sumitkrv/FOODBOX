import { useSyncExternalStore } from "react";

/*
 * The PIN code a visitor asked about. Only these six digits are kept in the browser, never an address.
 * It helps with looking around. What counts at the checkout is the PIN code of the chosen address.
 */
const key = "foodbox-delivery-pin";
export const pinPattern = /^[1-9]\d{5}$/;
const listeners = new Set();
let unsaved = "";

export function readPin(storage = globalThis.localStorage) {
  try {
    const value = storage.getItem(key);
    return pinPattern.test(value ?? "") ? value : "";
  } catch {
    // A browser that stores nothing still remembers it until the page closes.
    return unsaved;
  }
}

export function savePin(pin, storage = globalThis.localStorage) {
  const value = pinPattern.test(pin) ? pin : "";
  unsaved = value;
  try {
    if (value) storage.setItem(key, value); else storage.removeItem(key);
  } catch {
    // See above.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener) {
  const fromOtherTab = (event) => { if (event.key === key || event.key === null) listener(); };
  listeners.add(listener);
  window.addEventListener("storage", fromOtherTab);
  return () => { listeners.delete(listener); window.removeEventListener("storage", fromOtherTab); };
}

export const useDeliveryPin = () => useSyncExternalStore(subscribe, readPin, () => "");
