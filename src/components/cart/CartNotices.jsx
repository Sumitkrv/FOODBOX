import { Link, useLocation } from "react-router-dom";
import { useCart } from "@/context/CartContext";
import { clockText } from "@/lib/delivery-labels";

const link = "font-semibold underline disabled:opacity-50";
const names = (items) => items.map(({ name, quantity }) => `${quantity} × ${name ?? "Meal kit"}`).join(", ");

/** Everything that happened to the cart as a whole: failures, a finished sign-in, and what could not come along. */
export default function CartNotices() {
  const cart = useCart();
  const { pathname } = useLocation();
  const { failure, error, authUnavailable, busy, rejected, pending } = cart;
  const alert = "rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200";
  const info = "rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100";
  return (
    <div className="space-y-3 [&:not(:empty)]:mb-4">
      {cart.checkout && pathname !== "/checkout" && <p role="status" className={info}>
        You have a checkout in progress. It is reserved until {clockText(cart.checkout.expiresAt)}, and a change of the cart ends it. <Link to={`/checkout?session=${cart.checkout.id}`} onClick={() => cart.setIsOpen(false)} className={link}>Continue the checkout</Link>
      </p>}
      {(error || authUnavailable) && <p role="alert" className={alert}>
        {error?.message ?? "Your cart is temporarily unavailable."} <button type="button" onClick={cart.reload} className={link}>Try again</button>
      </p>}
      {failure && <p role="alert" className={alert}>
        {failure.error.message}{" "}
        {failure.retry && <><button type="button" disabled={busy} onClick={() => void failure.retry()} className={link}>Try the change again</button>{" "}</>}
        <button type="button" onClick={cart.dismissFailure} className={link}>Close</button>
      </p>}
      {cart.mergeError && <p role="alert" className={alert}>
        The selections from this device are not in your account yet. {cart.mergeError.message} {pending.length > 0 && <>They are kept on this device: {names(pending)}. </>}
        <button type="button" disabled={busy} onClick={cart.retryMerge} className={link}>Try again</button>
      </p>}
      {cart.notice && <p role="status" className={info}>{cart.notice} <button type="button" onClick={cart.dismissNotice} className={link}>Close</button></p>}
      {cart.mergeSkipped > 0 && <p role="status" className={info}>{cart.mergeSkipped} guest kit(s) could not be moved into your cart.</p>}
      {rejected.length > 0 && (
        <section aria-label="Selections that could not be added" className={info}>
          <p className="font-bold">Not in your cart</p>
          <ul className="mt-1 space-y-2">
            {rejected.map((item) => (
              <li key={item.ref}>
                <p><strong>{item.quantity} × {item.name ?? "Meal kit"}</strong> — {item.message}</p>
                <button type="button" disabled={busy} onClick={() => void cart.retryRejected(item)} className={`${link} mr-4`} aria-label={`Try to add ${item.name ?? "this selection"} again`}>Try again</button>
                <button type="button" onClick={() => cart.dropRejected(item.ref)} className={link} aria-label={`Forget ${item.name ?? "this selection"}`}>Forget it</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {cart.unreadable && <p role="status" className={info}>A part of the cart saved in this browser could not be read. The rest is below. <button type="button" onClick={cart.dismissUnreadable} className={link}>Close</button></p>}
      {!cart.keptOnDevice && <p role="status" className={info}>This browser does not allow the cart to be saved. It ends when you close this page.</p>}
      {cart.issues.filter(({ code }) => code === "SHARED_INGREDIENTS").map(({ code, message }) => <p key={code} role="status" className={info}>{message}</p>)}
    </div>
  );
}
