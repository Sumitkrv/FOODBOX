import { useState } from "react";
import ConfirmBox from "@/components/ui/ConfirmBox";
import { useCart } from "@/context/CartContext";

/** Emptying the cart cannot be undone, so it asks first. */
export default function ClearCart({ className }) {
  const { clearCart, busy, items } = useCart();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" disabled={busy} className={className} onClick={() => setAsking(true)}>Clear cart</button>
      {asking && (
        <ConfirmBox title="Clear the cart?" confirm="Clear everything" onCancel={() => setAsking(false)} onConfirm={() => { setAsking(false); void clearCart(); }}>
          <p>{items.length === 1 ? "The selection" : `All ${items.length} selections`} and the coupon are removed. This cannot be undone.</p>
        </ConfirmBox>
      )}
    </>
  );
}
