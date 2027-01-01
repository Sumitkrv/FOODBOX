// Razorpay's hosted Checkout. The script is loaded only when a customer starts a payment, and the card,
// UPI, and bank fields are all inside Razorpay's own window. FOODBOX never sees them.
const scriptUrl = "https://checkout.razorpay.com/v1/checkout.js";
let loading;

function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const failed = () => {
      script.remove();
      loading = undefined;
      reject(new Error("The payment window could not be opened. Check your connection or content blocker. Nothing was charged."));
    };
    script.src = scriptUrl;
    script.async = true;
    script.onload = () => window.Razorpay ? resolve() : failed();
    script.onerror = failed;
    document.head.append(script);
  });
  return loading;
}

/**
 * Opens the payment window for a payment that the API prepared. Resolves with `paid` and the signed
 * answer of Razorpay, or with `closed` and the last failure it reported, if any. Neither is proof.
 */
export async function openCheckout(launch) {
  await loadCheckout();
  return new Promise((resolve) => {
    let failure;
    const seconds = Math.floor((Date.parse(launch.expiresAt) - Date.parse(launch.serverTime)) / 1000);
    const checkout = new window.Razorpay({
      key: launch.keyId,
      order_id: launch.providerOrderId,
      amount: launch.amountMinor,
      currency: launch.currency,
      name: "FOODBOX",
      description: `Order ${launch.orderNumber.slice(0, 12)}`,
      prefill: launch.customer,
      theme: { color: "#FF6B35" },
      // The window closes when the reserved time ends.
      timeout: Math.max(1, seconds),
      retry: { enabled: true },
      modal: { confirm_close: true, ondismiss: () => resolve({ outcome: "closed", failure }) },
      handler: (response) => resolve({ outcome: "paid", response }),
    });
    checkout.on("payment.failed", (event) => { failure = event?.error?.description; });
    checkout.open();
  });
}

/**
 * Opens Razorpay's hosted window for authorising a recurring subscription.
 * Resolves with `authorized` and the signed answer, or `closed`. Neither is proof: the API verifies
 * the signature and fetches authoritative state from Razorpay.
 */
export async function openSubscriptionCheckout(launch) {
  await loadCheckout();
  return new Promise((resolve) => {
    let failure;
    const checkout = new window.Razorpay({
      key: launch.keyId,
      subscription_id: launch.providerSubscriptionId,
      name: "FOODBOX",
      description: "Meal box subscription authorization",
      theme: { color: "#FF6B35" },
      modal: { confirm_close: true, ondismiss: () => resolve({ outcome: "closed", failure }) },
      handler: (response) => resolve({ outcome: "authorized", response }),
    });
    checkout.on("payment.failed", (event) => { failure = event?.error?.description; });
    checkout.open();
  });
}
