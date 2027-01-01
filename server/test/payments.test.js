import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { createRazorpayProvider, ProviderError } from "../src/services/razorpay-provider.js";
import { openRefundStatuses, paidStatuses, paymentStatuses, paymentTransitions, refundStatuses, uncollected } from "../src/utils/payment-fields.js";

const keys = { keyId: "rzp_test_FakeKey000001", keySecret: "fake-key-secret-value", webhookSecret: "fake-webhook-secret-value", mode: "test" };
const sign = (secret, value) => createHmac("sha256", secret).update(value).digest("hex");
const answering = (status, body) => async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
const order = { id: "order_1", amount: 500, currency: "INR", receipt: "ref", status: "created" };

test("a signature counts only with the right secret over the exact values", () => {
  const provider = createRazorpayProvider(keys);
  const good = sign(keys.keySecret, "order_1|pay_1");
  assert.equal(provider.verifyCheckout("order_1", "pay_1", good), true);
  for (const bad of ["", undefined, good.slice(0, -2), `${good}00`, "z".repeat(64), sign(keys.webhookSecret, "order_1|pay_1")]) {
    assert.equal(provider.verifyCheckout("order_1", "pay_1", bad), false, String(bad));
  }
  assert.equal(provider.verifyCheckout("order_2", "pay_1", good), false);

  const body = Buffer.from('{"event":"payment.captured"}');
  assert.equal(provider.verifyWebhook(body, sign(keys.webhookSecret, body)), true);
  assert.equal(provider.verifyWebhook(body, sign(keys.keySecret, body)), false);
  assert.equal(provider.verifyWebhook(Buffer.from('{"event": "payment.captured"}'), sign(keys.webhookSecret, body)), false);
  const unconfigured = createRazorpayProvider({ ...keys, webhookSecret: undefined });
  assert.deepEqual([unconfigured.canReceiveWebhooks, unconfigured.verifyWebhook(body, sign(keys.webhookSecret, body))], [false, false]);
});

test("a refusal and an unknown result are told apart", async () => {
  const outcome = async (fetch) => {
    const error = await createRazorpayProvider(keys, { fetch }).fetchPayment("pay_1").then(() => assert.fail("Expected an error."), (thrown) => thrown);
    assert.ok(error instanceof ProviderError);
    assert.doesNotMatch(`${error.message} ${error.stack} ${JSON.stringify(error)}`, new RegExp(`${keys.keySecret}|Basic `));
    return error.outcome;
  };
  assert.equal(await outcome(answering(400, { error: { code: "BAD_REQUEST_ERROR" } })), "rejected");
  assert.equal(await outcome(answering(401, {})), "rejected");
  for (const status of [408, 409, 429, 500, 503]) assert.equal(await outcome(answering(status, {})), "unknown", String(status));
  assert.equal(await outcome(answering(400, { error: { description: "Request is in progress" } })), "unknown");
  assert.equal(await outcome(answering(200, "not JSON")), "unknown");
  assert.equal(await outcome(answering(200, { surprising: true })), "unknown");
  assert.equal(await outcome(async () => { throw new TypeError("fetch failed"); }), "unknown");
});

test("orders ask for automatic capture and refunds carry their own key", async () => {
  const sent = [];
  const fetch = async (url, options) => {
    sent.push({ url, ...options, body: options.body && JSON.parse(options.body) });
    return new Response(JSON.stringify(url.endsWith("/orders") ? order : { id: "rfnd_1", amount: 500, currency: "INR", payment_id: "pay_1", status: "pending" }));
  };
  const provider = createRazorpayProvider(keys, { fetch });
  await provider.createOrder({ amountMinor: 500, currency: "INR", reference: "ref", captureMinutes: 3 });
  await provider.createRefund({ providerPaymentId: "pay_1", amountMinor: 500, reference: "rf_reference" });
  assert.deepEqual([sent[0].url, sent[0].body.partial_payment, sent[0].body.payment.capture_options.automatic_expiry_period], ["https://api.razorpay.com/v1/orders", false, 12]);
  assert.deepEqual([sent[1].url, sent[1].headers["X-Refund-Idempotency"], sent[1].body.receipt], ["https://api.razorpay.com/v1/payments/pay_1/refund", "rf_reference", "rf_reference"]);
  assert.equal(sent[0].headers.Authorization, `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString("base64")}`);
});

test("payment states only move forward", () => {
  assert.deepEqual(Object.keys(paymentTransitions).sort(), [...paymentStatuses].sort());
  for (const targets of Object.values(paymentTransitions)) for (const target of targets) assert.ok(paymentStatuses.includes(target), target);
  // Money that arrived is never "unpaid" again.
  const unpaid = ["pending_payment", "authorized", "failed", "cancelled", "pending_collection", "pending"];
  for (const status of [...paidStatuses, "refunded"]) {
    assert.deepEqual(paymentTransitions[status].filter((target) => unpaid.includes(target)), [], status);
  }
  for (const status of uncollected) assert.deepEqual(paymentTransitions[status], ["collected", "cancelled"]);
  assert.deepEqual(refundStatuses.filter((status) => !openRefundStatuses.includes(status)), ["processed", "failed"]);
});
