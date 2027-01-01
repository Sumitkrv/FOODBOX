import { useRef, useState } from "react";
import { privateWrite } from "./auth-client";
import { newKey } from "./guest-cart";
import { openCheckout } from "./razorpay";

export const stageText = { starting: "Preparing payment…", open: "Waiting for payment…", verifying: "Verifying payment…" };
const slow = { timeoutMs: 30_000 };

/**
 * Pays for a held checkout: asks the API for a gateway order, opens Razorpay, and hands the answer back to
 * the API to verify. `pay` resolves with `paid: true` once Razorpay says a payment went through, also when
 * the verification could not be reached: the order page then shows what the API finds out.
 */
export function useOnlinePayment() {
  const [state, setState] = useState({});
  const working = useRef(false);
  const request = useRef({});

  async function pay({ checkoutSessionId, fingerprint }) {
    if (working.current) return null;
    working.current = true;
    setState({ stage: "starting" });
    let orderNumber = null;
    try {
      // After a lost answer the same request keeps its key, so no second payment is started.
      if (request.current.session !== checkoutSessionId) request.current = { session: checkoutSessionId, key: newKey() };
      const launch = await privateWrite(`/checkout/sessions/${checkoutSessionId}/payment-attempts`, "POST", { fingerprint }, { ...slow, idempotencyKey: request.current.key });
      orderNumber = launch.orderNumber;
      setState({ stage: "open" });
      const result = await openCheckout(launch);
      if (result.outcome === "closed") {
        setState({
          notice: `${result.failure ? `The payment did not go through: ${result.failure}` : "You closed the payment window before a payment was confirmed."} If money left your account, do not pay again. Check the status of the order first.`,
        });
        return { orderNumber, paid: false };
      }
      setState({ stage: "verifying" });
      const { response } = result;
      try {
        await privateWrite("/payments/razorpay/verify", "POST", {
          orderNumber, razorpayOrderId: response.razorpay_order_id, razorpayPaymentId: response.razorpay_payment_id, razorpaySignature: response.razorpay_signature,
        }, slow);
      } catch (error) {
        setState({ error });
        return { orderNumber, paid: true };
      }
      setState({});
      return { orderNumber, paid: true };
    } catch (error) {
      if (error.status && error.status < 500) request.current = {};
      setState({ error });
      return { orderNumber, paid: false, error };
    } finally {
      working.current = false;
    }
  }
  return { ...state, busy: Boolean(state.stage), pay };
}
