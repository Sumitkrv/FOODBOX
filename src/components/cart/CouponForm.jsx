import { useState } from "react";
import { useCart } from "@/context/CartContext";

/** One coupon per cart. The API decides whether it counts, and looks again whenever the cart changes. */
export default function CouponForm({ onChange }) {
  const { coupon, busy, applyCoupon, removeCoupon } = useCart();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  async function change(work) {
    setError("");
    try {
      await work();
      setCode("");
      onChange?.();
    } catch (failure) {
      setError(failure.message);
    }
  }
  return (
    <div className="my-4 border-y border-gray-100 py-4 dark:border-gray-800">
      {coupon ? (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
          <p role="status"><strong>{coupon.code || "Saved coupon"}</strong> · {coupon.applied ? "Applied" : "Not applied"}</p>
          <button type="button" disabled={busy} onClick={() => change(removeCoupon)} className="min-h-11 font-semibold underline disabled:opacity-50">Remove coupon</button>
        </div>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); void change(() => applyCoupon(code)); }} className="flex flex-wrap items-end gap-2">
          <label className="min-w-28 flex-1 text-sm font-semibold">Coupon code
            <input value={code} onChange={(event) => setCode(event.target.value)} required maxLength={32} autoComplete="off" autoCapitalize="characters" spellCheck="false"
              className="mt-1 block min-h-11 w-full rounded-xl border border-gray-300 bg-white p-2 text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-white" />
          </label>
          <button type="submit" disabled={busy} className="btn-secondary disabled:opacity-50">Apply</button>
        </form>
      )}
      {(error || coupon?.message) && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{error || coupon.message}</p>}
    </div>
  );
}
