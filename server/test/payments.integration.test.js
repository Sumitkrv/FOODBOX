// Online payment against a fake gateway. These tests prove the rules of FOODBOX, not that Razorpay
// behaves as the fake does: that needs the test mode of a real account.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseEnv } from "../src/config/env.js";
import * as responses from "../src/docs/responses.js";
import { runPaymentJobs } from "../src/services/payment-reconciliation.js";
import { createPaymentProvider } from "../src/services/razorpay-provider.js";
import { browser, needsMongo, origin } from "../test-support/api.js";
import { failed, ok, startShop } from "../test-support/checkout.js";
import { fakeRazorpay, testSettings } from "../test-support/fake-razorpay.js";

const keyed = (key = randomUUID()) => ({ "Idempotency-Key": key });
const matches = (name, data) => {
  responses[name].parse(data);
  return data;
};

async function paymentShop(t, name, env = {}) {
  const gateway = fakeRazorpay();
  const shop = await startShop(t, name, { env: { ...testSettings, ...env }, dependencies: { paymentFetch: gateway.fetch } });
  const { models, admin, api } = shop;
  const provider = createPaymentProvider(api.config, { fetch: gateway.fetch });
  const admins = admin.client;

  const held = async (person, slot) => {
    const reply = await person.prepare(slot);
    assert.ok([200, 201].includes(reply.status), JSON.stringify(reply.error));
    return reply.data;
  };
  const start = (person, checkout, { key, body } = {}) => person.send("POST", `/checkout/sessions/${checkout.id}/payment-attempts`, body ?? { fingerprint: checkout.fingerprint }, keyed(key));
  /** Fills the cart, holds a checkout, and starts its payment. */
  async function begin(person, { slot, coupon, add = true } = {}) {
    slot ??= await shop.slot({ inHours: 48 });
    if (add) await person.add();
    if (coupon) await person.apply(coupon);
    const checkout = await held(person, slot);
    const launch = matches("PaymentLaunch", ok(await start(person, checkout)));
    return { slot, checkout, launch, number: launch.orderNumber };
  }
  const confirmation = (launch, payment, extra = {}) => ({
    orderNumber: launch.orderNumber, razorpayOrderId: launch.providerOrderId, razorpayPaymentId: payment.id,
    razorpaySignature: gateway.signature(launch.providerOrderId, payment.id), ...extra,
  });
  const verify = (person, body) => person.send("POST", "/payments/razorpay/verify", body);
  async function deliver(message) {
    const response = await fetch(`${api.base}/payments/razorpay/webhook`, { method: "POST", headers: message.headers, body: message.body });
    return { status: response.status, ...(await response.json()) };
  }
  const captured = (payment, options) => deliver(gateway.webhook("payment.captured", { payment }, options));
  async function paid(person, options) {
    const attempt = await begin(person, options);
    const payment = gateway.pay(attempt.launch.providerOrderId);
    ok(await verify(person, confirmation(attempt.launch, payment)));
    return { ...attempt, payment };
  }
  const order = (number) => models.Order.findOne({ orderNumber: number }).lean();
  const money = async (number) => models.Payment.findOne({ order: (await order(number))._id }).lean();
  async function state({ checkout, number, slot }) {
    const [session, record, payment] = [await models.CheckoutSession.findById(checkout.id).lean(), await order(number), await money(number)];
    const reservation = await models.InventoryReservation.findById(session.inventoryReservation).lean();
    const redemption = session.couponRedemption && await models.CouponRedemption.findById(session.couponRedemption).lean();
    return {
      order: record.status, payment: payment.status, checkout: session.status, reservation: reservation.state,
      places: await shop.places(slot), ...(redemption && { coupon: redemption.state }),
    };
  }
  const paymentOf = async (number) => String((await money(number))._id);
  const adminRead = async (path) => ok(await admins.request(path));
  const refund = async (number, body, key) => admins.send("POST", `/admin/payments/${await paymentOf(number)}/refunds`, body, keyed(key));
  const view = async (person, number) => matches("PaymentStatus", ok(await person.client.request(`/orders/${number}/payment`)));
  return { ...shop, gateway, provider, held, start, begin, confirmation, verify, deliver, captured, paid, order, money, state, paymentOf, adminRead, refund, view, admins };
}

test("online payment is off until it is configured", () => {
  const base = { NODE_ENV: "test" };
  assert.equal(parseEnv(base).payments.onlineEnabled, false);
  assert.equal(parseEnv(base).payments.razorpay, undefined);
  assert.equal(createPaymentProvider(parseEnv(base)), null);
  assert.throws(() => parseEnv({ ...base, PAYMENTS_ONLINE_ENABLED: "true" }), /RAZORPAY_KEY_ID.*RAZORPAY_KEY_SECRET.*RAZORPAY_WEBHOOK_SECRET/);
  assert.throws(() => parseEnv({ ...base, ...testSettings, RAZORPAY_WEBHOOK_SECRET: "" }), /RAZORPAY_WEBHOOK_SECRET/);
  assert.throws(() => parseEnv({ ...base, RAZORPAY_KEY_ID: "rzp_test_FakeKey000001" }), /RAZORPAY_KEY_SECRET/);
  assert.throws(() => parseEnv({ ...base, ...testSettings, RAZORPAY_KEY_ID: "rzp_live_FakeKey000001" }), /test mode key outside production/);
  assert.throws(() => parseEnv({ ...base, ...testSettings, RAZORPAY_KEY_ID: "not-a-key" }), /RAZORPAY_KEY_ID/);
  // Keys without the switch keep earlier payments reconcilable.
  const off = parseEnv({ ...base, ...testSettings, PAYMENTS_ONLINE_ENABLED: "false" });
  assert.deepEqual([off.payments.onlineEnabled, off.payments.razorpay.mode], [false, "test"]);
});

test("a payment starts once, for the held amount, and commits nothing", needsMongo, async (t) => {
  const shop = await paymentShop(t, "initiation"), { models, gateway } = shop;
  const asha = await shop.person("asha"), bharat = await shop.person("bharat");

  await t.test("the order waits for its money while the holds and the cart stay", async () => {
    const attempt = await shop.begin(asha);
    const { launch, checkout } = attempt;
    assert.deepEqual([launch.amountMinor, launch.currency, launch.mode, launch.keyId], [checkout.pricing.totalMinor, "INR", "test", testSettings.RAZORPAY_KEY_ID]);
    assert.doesNotMatch(JSON.stringify(launch), /secret/i);
    assert.deepEqual(await shop.state(attempt), { order: "pending_payment", payment: "pending_payment", checkout: "HELD", reservation: "HELD", places: [1, 0] });
    assert.equal((await asha.cart()).items.length, 1);
    const [sent] = gateway.calls.filter(({ method, path }) => method === "POST" && path === "/orders");
    assert.deepEqual([sent.body.amount, sent.body.partial_payment, sent.body.payment.capture], [checkout.pricing.totalMinor, false, "automatic"]);
    assert.ok(sent.body.receipt.length <= 40);

    const again = ok(await shop.start(asha, checkout));
    assert.deepEqual([again.orderNumber, again.providerOrderId], [launch.orderNumber, launch.providerOrderId]);
    assert.equal(gateway.made("POST", /^\/orders$/), 1);
    assert.deepEqual([await models.Order.countDocuments(), await models.Payment.countDocuments()], [1, 1]);
    const reading = matches("CheckoutSession", await asha.read(checkout.id));
    assert.deepEqual([reading.payment, reading.paymentMethods.map(({ id }) => id)], [{ orderNumber: launch.orderNumber, status: "pending_payment" }, ["online"]]);
    // Cash on delivery cannot run beside it.
    failed(await asha.steps.order(checkout.id), 409, "PAYMENT_IN_PROGRESS");

    // Adding to the cart keeps the paying checkout.
    await asha.add(shop.palak, {});
    assert.equal((await asha.read(checkout.id)).status, "HELD");
    ok(await asha.cancel(checkout.id));
    assert.deepEqual(await shop.state(attempt), { order: "cancelled", payment: "cancelled", checkout: "CANCELLED", reservation: "RELEASED", places: [0, 0] });
    failed(await shop.start(asha, checkout), 409, "CHECKOUT_EXPIRED");
    await shop.consistent();
  });

  await t.test("the browser chooses neither the amount nor another customer's checkout", async () => {
    await bharat.add();
    const checkout = await shop.held(bharat, await shop.slot({ inHours: 48 }));
    failed(await shop.start(bharat, checkout, { body: { fingerprint: checkout.fingerprint, amountMinor: 1 } }), 422, "VALIDATION_ERROR");
    failed(await shop.start(bharat, checkout, { body: { fingerprint: "0".repeat(64) } }), 409, "QUOTE_CHANGED");
    failed(await shop.start(asha, checkout), 404, "CHECKOUT_NOT_FOUND");
    failed(await shop.admins.send("POST", `/checkout/sessions/${checkout.id}/payment-attempts`, { fingerprint: checkout.fingerprint }, keyed()), 403, "FORBIDDEN");
    failed(await bharat.send("POST", `/checkout/sessions/${checkout.id}/payment-attempts`, { fingerprint: checkout.fingerprint }), 422, "INVALID_IDEMPOTENCY_KEY");

    const replies = await Promise.all([shop.start(bharat, checkout), shop.start(bharat, checkout), shop.start(bharat, checkout)]);
    const launches = replies.filter(({ status }) => status === 200).map(({ data }) => data);
    assert.ok(launches.length >= 1, JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(new Set(launches.map(({ providerOrderId }) => providerOrderId)).size, 1);
    assert.equal(await models.Order.countDocuments({ checkoutSession: checkout.id }), 1);
    assert.equal([...gateway.orders.values()].filter(({ amount }) => amount === checkout.pricing.totalMinor).length, 2, "One gateway order for each of the two checkouts.");
    ok(await bharat.cancel(checkout.id));
  });

  await t.test("an outage and a lost answer create one order at the gateway", async () => {
    const chitra = await shop.person("chitra");
    await chitra.add();
    const checkout = await shop.held(chitra, await shop.slot({ inHours: 48 }));
    const before = gateway.orders.size;

    gateway.fail("POST", /^\/orders$/, "network");
    failed(await shop.start(chitra, checkout), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(gateway.orders.size, before);
    let stored = await models.Payment.findOne({ "operation.state": "unknown" }).lean();
    assert.ok(stored && !stored.providerOrderId);

    // The gateway creates the order, and the answer is lost.
    gateway.fail("POST", /^\/orders$/, "lost");
    failed(await shop.start(chitra, checkout), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal(gateway.orders.size, before + 1);
    const posts = gateway.made("POST", /^\/orders$/);
    const launch = ok(await shop.start(chitra, checkout));
    assert.equal(gateway.made("POST", /^\/orders$/), posts, "It was found by its reference, not sent again.");
    assert.equal(gateway.orders.size, before + 1);
    stored = await models.Payment.findById(stored._id).lean();
    assert.deepEqual([stored.providerOrderId, stored.operation.state], [launch.providerOrderId, "succeeded"]);
    ok(await chitra.cancel(checkout.id));
  });

  await t.test("switched off, nothing new starts", async () => {
    const off = await shop.api.listen(parseEnv({ ...shop.api.settings, PAYMENTS_ONLINE_ENABLED: "false" }));
    const dev = browser(off, asha.cookies);
    failed(await dev.send("POST", `/checkout/sessions/${"a".repeat(24)}/payment-attempts`, { fingerprint: "0".repeat(64) }, keyed()), 503, "PAYMENT_METHOD_UNAVAILABLE");
  });
});

test("only a verified capture of the right amount confirms an order", needsMongo, async (t) => {
  const shop = await paymentShop(t, "verification"), { models, gateway } = shop;
  const asha = await shop.person("asha"), bharat = await shop.person("bharat");
  await shop.coupon("WELCOME10");

  await t.test("a forged or foreign confirmation is refused", async () => {
    const attempt = await shop.begin(asha, { coupon: "WELCOME10" }), { launch } = attempt;
    const payment = gateway.pay(launch.providerOrderId);
    const good = shop.confirmation(launch, payment);
    failed(await shop.verify(asha, { ...good, razorpaySignature: "0".repeat(64) }), 400, "PAYMENT_SIGNATURE_INVALID");
    failed(await shop.verify(asha, { ...good, razorpayOrderId: "order_Fake9999999999", razorpaySignature: gateway.signature("order_Fake9999999999", payment.id) }), 400, "PAYMENT_SIGNATURE_INVALID");
    const invented = "pay_Fake9999999999";
    failed(await shop.verify(asha, { ...good, razorpayPaymentId: invented, razorpaySignature: gateway.signature(launch.providerOrderId, invented) }), 400, "PAYMENT_SIGNATURE_INVALID");
    failed(await shop.verify(bharat, good), 404, "NOT_FOUND");
    assert.equal((await shop.state(attempt)).order, "pending_payment");

    // Added after the payment started: it has to survive the confirmation.
    await asha.add(shop.palak, {});
    const confirmed = matches("PaymentStatus", ok(await shop.verify(asha, good)));
    assert.deepEqual([confirmed.orderStatus, confirmed.status, confirmed.capturedMinor], ["confirmed", "captured", launch.amountMinor]);
    assert.equal(confirmed.document.kind, "payment_receipt");
    assert.doesNotMatch(JSON.stringify(confirmed), new RegExp(`${payment.id}|${launch.providerOrderId}`));
    assert.deepEqual(await shop.state(attempt), { order: "confirmed", payment: "captured", checkout: "CONSUMED", reservation: "COMMITTED", coupon: "CONFIRMED", places: [0, 1] });
    const cart = await asha.cart();
    assert.equal(cart.items.length, 1, "Only what was bought left the cart.");
    assert.equal(cart.coupon, null);

    // Again, and from the webhook as well: nothing happens twice.
    ok(await shop.verify(asha, good));
    ok(await shop.captured(payment));
    assert.deepEqual(await shop.places(attempt.slot), [0, 1]);
    assert.equal(await models.PaymentEvent.countDocuments({ type: "PAYMENT_CAPTURED" }), 1);
    assert.equal(await models.OrderStatusHistory.countDocuments({ order: (await shop.order(attempt.number))._id, event: "ORDER_CONFIRMED" }), 1);
    await assert.rejects(models.PaymentEvent.updateOne({}, { $set: { to: "refunded" } }));
    await shop.consistent();
  });

  await t.test("an authorised payment stays pending until it is captured", async () => {
    const attempt = await shop.begin(bharat), { launch } = attempt;
    const payment = gateway.pay(launch.providerOrderId, { status: "authorized" });
    const reply = ok(await shop.verify(bharat, shop.confirmation(launch, payment)));
    assert.deepEqual([reply.orderStatus, reply.status, reply.capturedMinor, reply.canRetry], ["pending_payment", "authorized", 0, false]);
    failed(await shop.start(bharat, attempt.checkout), 409, "PAYMENT_IN_PROGRESS");
    failed(await bharat.send("POST", `/orders/${attempt.number}/cancel`, { version: (await shop.order(attempt.number)).__v }), 409, "CANCELLATION_UNAVAILABLE");
    gateway.capture(payment.id);
    ok(await shop.captured(payment));
    assert.equal((await shop.state(attempt)).order, "confirmed");
  });

  await t.test("a wrong amount or currency never fulfils", async () => {
    for (const [options, code] of [[{ amount: 100 }, "PAYMENT_AMOUNT_MISMATCH"], [{ currency: "USD" }, "PAYMENT_CURRENCY_MISMATCH"]]) {
      const person = await shop.person(`mismatch-${code.toLowerCase().split("_")[1]}`);
      const attempt = await shop.begin(person);
      const payment = gateway.pay(attempt.launch.providerOrderId, options);
      failed(await shop.verify(person, shop.confirmation(attempt.launch, payment)), 409, code);
      const now = await shop.state(attempt);
      assert.deepEqual([now.order, now.payment, now.reservation], ["pending_payment", "reconciliation_required", "HELD"]);
      failed(await shop.start(person, attempt.checkout), 409, "PAYMENT_RECONCILIATION_REQUIRED");
    }
  });

  await t.test("a failed try can be repeated on the same order", async () => {
    const dev = await shop.person("dev"), attempt = await shop.begin(dev), { launch } = attempt;
    ok(await shop.deliver(gateway.webhook("payment.failed", { payment: gateway.pay(launch.providerOrderId, { status: "failed" }) })));
    let view = await shop.view(dev, attempt.number);
    assert.deepEqual([view.status, view.canRetry, view.retry.checkoutSessionId], ["failed", true, attempt.checkout.id]);
    const again = ok(await shop.start(dev, attempt.checkout));
    assert.equal(again.providerOrderId, launch.providerOrderId);
    ok(await shop.verify(dev, shop.confirmation(launch, gateway.pay(launch.providerOrderId))));
    view = await shop.view(dev, attempt.number);
    assert.deepEqual([view.status, view.orderStatus, view.attempts.map(({ status }) => status)], ["captured", "confirmed", ["failed", "captured"]]);
  });
});

test("webhooks are signed, stored once, and survive disorder", needsMongo, async (t) => {
  const shop = await paymentShop(t, "webhooks"), { models, gateway } = shop;
  const asha = await shop.person("asha");

  await t.test("a wrong signature or another secret changes nothing", async () => {
    const attempt = await shop.begin(asha), payment = gateway.pay(attempt.launch.providerOrderId);
    const forged = gateway.webhook("payment.captured", { payment }, { secret: "some-other-secret-value" });
    failed(await shop.deliver(forged), 400, "PAYMENT_SIGNATURE_INVALID");
    const changed = gateway.webhook("payment.captured", { payment });
    failed(await shop.deliver({ ...changed, body: changed.body.replace(`"amount":${payment.amount}`, `"amount":${payment.amount + 1}`) }), 400, "PAYMENT_SIGNATURE_INVALID");
    assert.equal(await models.WebhookEvent.countDocuments(), 0);

    // No session and no CSRF token, only the signature. A repeat counts once.
    const message = gateway.webhook("payment.captured", { payment });
    assert.deepEqual(matches("WebhookReceipt", (await shop.deliver(message)).data), { received: true, duplicate: false });
    assert.deepEqual((await shop.deliver(message)).data, { received: true, duplicate: true });
    assert.equal((await shop.state(attempt)).order, "confirmed");
    assert.equal(await models.WebhookEvent.countDocuments(), 1);
    const stored = JSON.stringify(await models.WebhookEvent.find().lean());
    assert.doesNotMatch(stored, /payer@|9999999999|payer@upi/, "The customer's details are not kept.");

    // Older news arrives late.
    ok(await shop.deliver(gateway.webhook("payment.authorized", { payment: { ...payment, status: "authorized", captured: false } })));
    ok(await shop.deliver(gateway.webhook("payment.failed", { payment: { ...payment, status: "failed", captured: false } })));
    const now = await shop.state(attempt);
    assert.deepEqual([now.order, now.payment, now.places], ["confirmed", "captured", [0, 1]]);
    ok(await shop.deliver(gateway.webhook("payment.downtime.started", {})));
    assert.equal(await models.WebhookEvent.countDocuments({ status: "ignored" }), 1);
  });

  await t.test("a callback and a webhook at the same moment confirm once", async () => {
    const bharat = await shop.person("bharat"), attempt = await shop.begin(bharat), payment = gateway.pay(attempt.launch.providerOrderId);
    const [first, second] = await Promise.all([
      shop.verify(bharat, shop.confirmation(attempt.launch, payment)), shop.captured(payment),
    ]);
    assert.deepEqual([first.status, second.status], [200, 200], JSON.stringify([first.error, second.error]));
    const record = await shop.money(attempt.number);
    assert.equal(await models.PaymentEvent.countDocuments({ payment: record._id, type: "PAYMENT_CAPTURED" }), 1);
    assert.deepEqual(await shop.places(attempt.slot), [0, 1]);
    await shop.consistent();
  });

  await t.test("an event that was stored and not processed is processed later", async () => {
    const chitra = await shop.person("chitra"), attempt = await shop.begin(chitra), payment = gateway.pay(attempt.launch.providerOrderId);
    // As after a restart right after the event was accepted.
    await models.WebhookEvent.create({
      provider: "razorpay", eventId: "evt_restart", event: "payment.captured", bodyDigest: "a".repeat(64), status: "received",
      payment: { providerOrderId: attempt.launch.providerOrderId, providerPaymentId: payment.id, amountMinor: payment.amount, currency: "INR", status: "captured" },
      availableAt: new Date(Date.now() - 1000), purgeAt: new Date(Date.now() + 86_400_000),
    });
    await runPaymentJobs({ provider: shop.provider });
    assert.equal((await shop.state(attempt)).order, "confirmed");
    assert.equal((await models.WebhookEvent.findOne({ eventId: "evt_restart" }).lean()).status, "processed");
  });

  await t.test("a payment nobody reported is found by reconciliation", async () => {
    const dev = await shop.person("dev"), attempt = await shop.begin(dev);
    gateway.pay(attempt.launch.providerOrderId);
    await models.PaymentJob.updateMany({ status: "due" }, { $set: { nextRunAt: new Date(Date.now() - 1000) } });
    await runPaymentJobs({ provider: shop.provider });
    assert.deepEqual([(await shop.state(attempt)).order, (await shop.money(attempt.number)).status], ["confirmed", "captured"]);
    assert.equal((await models.PaymentJob.findOne({ key: `payment:${await shop.paymentOf(attempt.number)}` }).lean()).status, "done");

    // While the gateway is down, a check is put off and nothing is assumed.
    const esha = await shop.person("esha"), waiting = await shop.begin(esha), key = `payment:${await shop.paymentOf(waiting.number)}`;
    await models.PaymentJob.updateOne({ key }, { $set: { nextRunAt: new Date(Date.now() - 1000), attempts: 3 } });
    gateway.fail("GET", /\/payments$/, "network");
    await runPaymentJobs({ provider: shop.provider });
    const job = await models.PaymentJob.findOne({ key }).lean();
    assert.deepEqual([job.status, job.attempts, job.lastError], ["due", 4, "NETWORK"]);
    assert.ok(job.nextRunAt > new Date(Date.now() + 5 * 60_000));
    assert.equal((await shop.state(waiting)).payment, "pending_payment");
  });
});

test("money that cannot be used is kept on record and returned", needsMongo, async (t) => {
  const shop = await paymentShop(t, "exceptions"), { models, gateway } = shop;
  await shop.coupon("WELCOME10");

  await t.test("a payment after the reserved time is recorded, not fulfilled", async () => {
    const asha = await shop.person("asha"), attempt = await shop.begin(asha, { coupon: "WELCOME10" });
    await shop.runOut(attempt.checkout.id);
    await models.Order.collection.updateOne({ orderNumber: attempt.number }, { $set: { paymentDueAt: new Date(Date.now() - 1000) } });
    const payment = gateway.pay(attempt.launch.providerOrderId);
    ok(await shop.captured(payment));
    assert.deepEqual(await shop.state(attempt), { order: "cancelled", payment: "captured", checkout: "EXPIRED", reservation: "EXPIRED", coupon: "RELEASED", places: [0, 0] });
    const view = await shop.view(asha, attempt.number);
    assert.deepEqual([view.refundDueMinor, view.capturedMinor], [payment.amount, payment.amount]);
    assert.match(view.message, /after the reserved time ran out/);
    assert.equal((await asha.cart()).items.length, 1, "The cart is kept.");
    const queue = await shop.adminRead("/admin/payments?attention=true");
    assert.equal(matches("AdminPayment", queue[0]).exception.code, "LATE_CAPTURE");

    const reply = matches("PaymentRefund", ok(await shop.refund(attempt.number, { amountMinor: payment.amount, reason: "The order could not be confirmed" }), 201));
    assert.equal(reply.status, "pending", "Accepted by the gateway is not processed yet.");
    ok(await shop.deliver(gateway.webhook("refund.processed", { refund: gateway.settleRefund(reply.providerRefundId), payment })));
    const after = await shop.money(attempt.number);
    assert.deepEqual([after.status, after.refundDueMinor, after.refundedMinor, after.exception], ["refunded", 0, payment.amount, undefined]);
    await shop.consistent();
  });

  await t.test("a second charge of a paid order is flagged and returned on its own", async () => {
    const bharat = await shop.person("bharat"), attempt = await shop.paid(bharat);
    const second = gateway.pay(attempt.launch.providerOrderId);
    ok(await shop.captured(second));
    let detail = matches("AdminPaymentDetail", await shop.adminRead(`/admin/payments/${await shop.paymentOf(attempt.number)}`));
    const extra = detail.attempts.find((item) => item.extra);
    assert.deepEqual([detail.exception.code, detail.capturedMinor, extra.refundableMinor], ["EXTRA_CAPTURE", attempt.launch.amountMinor, second.amount]);
    const reply = ok(await shop.refund(attempt.number, { amountMinor: second.amount, reason: "Charged twice", attemptId: extra.id }), 201);
    ok(await shop.deliver(gateway.webhook("refund.processed", { refund: gateway.settleRefund(reply.providerRefundId) })));
    detail = await shop.adminRead(`/admin/payments/${await shop.paymentOf(attempt.number)}`);
    assert.deepEqual([detail.exception, detail.status, detail.refundedMinor, detail.refunds[0].extraCharge], [undefined, "captured", 0, true]);
    assert.equal((await shop.order(attempt.number)).status, "confirmed");
  });

  await t.test("a failure part-way leaves nothing half done", async () => {
    const dev = await shop.person("dev"), attempt = await shop.begin(dev);
    const confirmation = shop.confirmation(attempt.launch, gateway.pay(attempt.launch.providerOrderId));
    // Emptying the cart is the last step of a confirmation.
    const { save } = models.Cart.prototype;
    models.Cart.prototype.save = async () => { throw new Error("Injected for this test."); };
    try {
      failed(await shop.verify(dev, confirmation), 500, "INTERNAL_ERROR");
    } finally {
      models.Cart.prototype.save = save;
    }
    assert.deepEqual(await shop.state(attempt), { order: "pending_payment", payment: "pending_payment", checkout: "HELD", reservation: "HELD", places: [1, 0] });
    assert.equal(await models.PaymentAttempt.countDocuments({ payment: await shop.paymentOf(attempt.number) }), 0);
    ok(await shop.verify(dev, confirmation));
    assert.equal((await shop.state(attempt)).order, "confirmed");
    await shop.consistent();
  });

  await t.test("cancelling while the money arrives loses neither", async () => {
    for (const name of ["esha", "farah", "gopal"]) {
      const person = await shop.person(name), attempt = await shop.begin(person);
      const payment = gateway.pay(attempt.launch.providerOrderId);
      const [cancel] = await Promise.all([person.cancel(attempt.checkout.id), shop.captured(payment)]);
      // Told again, in case the two writes met and the first delivery was put off.
      ok(await shop.captured(payment));
      const now = await shop.state(attempt), record = await shop.money(attempt.number);
      assert.equal(record.capturedMinor, payment.amount, JSON.stringify([now, cancel.error]));
      if (now.order === "confirmed") {
        assert.deepEqual([now.checkout, now.reservation, now.places, record.refundDueMinor], ["CONSUMED", "COMMITTED", [0, 1], 0]);
      } else {
        assert.deepEqual([now.order, now.reservation, now.places, record.refundDueMinor], ["cancelled", "RELEASED", [0, 0], payment.amount]);
      }
    }
    await shop.consistent();
  });

  await t.test("a recalled batch ends a paying checkout", async () => {
    const chitra = await shop.person("chitra"), attempt = await shop.begin(chitra);
    const session = await models.CheckoutSession.findById(attempt.checkout.id).lean();
    const reservation = await models.InventoryReservation.findById(session.inventoryReservation).lean();
    const batch = reservation.allocations[0].batch;
    await models.StockBatch.collection.updateOne({ _id: batch }, { $set: { status: "RECALLED" } });
    const payment = gateway.pay(attempt.launch.providerOrderId);
    ok(await shop.captured(payment));
    const now = await shop.state(attempt);
    assert.deepEqual([now.order, now.payment, now.reservation], ["cancelled", "captured", "INVALIDATED"]);
    assert.equal((await shop.money(attempt.number)).refundDueMinor, payment.amount);
    await models.StockBatch.collection.updateOne({ _id: batch }, { $set: { status: "AVAILABLE" } });
  });
});

test("refunds never pass what was captured", needsMongo, async (t) => {
  const shop = await paymentShop(t, "refunds"), { models, gateway } = shop;
  const asha = await shop.person("asha");
  const attempt = await shop.paid(asha), total = attempt.launch.amountMinor, reason = "A damaged box";
  const paymentId = await shop.paymentOf(attempt.number);

  await t.test("only an administrator, and only up to the capture", async () => {
    failed(await asha.send("POST", `/admin/payments/${paymentId}/refunds`, { amountMinor: 100, reason }, keyed()), 403, "FORBIDDEN");
    failed(await shop.refund(attempt.number, { amountMinor: total + 1, reason }), 409, "REFUND_AMOUNT_EXCEEDED");
    failed(await shop.refund(attempt.number, { amountMinor: 50, reason }), 422, "VALIDATION_ERROR");
    failed(await shop.refund(attempt.number, { amountMinor: 100 }), 422, "VALIDATION_ERROR");
    failed(await shop.refund(attempt.number, { amountMinor: 100, reason, offlineReference: "X-1234" }), 409, "REFUND_NOT_ALLOWED");
    assert.equal(gateway.refunds.size, 0);
  });

  await t.test("two large refunds at once: one of them, and the same key refunds once", async () => {
    const most = total - 1000;
    const replies = await Promise.all([shop.refund(attempt.number, { amountMinor: most, reason }), shop.refund(attempt.number, { amountMinor: most, reason })]);
    assert.deepEqual(replies.map(({ status }) => status).sort(), [201, 409], JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(replies.find(({ status }) => status === 409).error.code, "REFUND_AMOUNT_EXCEEDED");
    assert.equal(gateway.refunds.size, 1);

    const key = randomUUID(), body = { amountMinor: 400, reason };
    const first = ok(await shop.refund(attempt.number, body, key), 201);
    assert.equal(ok(await shop.refund(attempt.number, body, key), 200).id, first.id);
    failed(await shop.refund(attempt.number, { ...body, amountMinor: 500 }, key), 409, "IDEMPOTENCY_CONFLICT");
    assert.equal(gateway.refunds.size, 2);
    ok(await shop.refund(attempt.number, { amountMinor: 600, reason }), 201);
    failed(await shop.refund(attempt.number, { amountMinor: 100, reason }), 409, "REFUND_ALREADY_REQUESTED");
    const record = await shop.money(attempt.number);
    assert.deepEqual([record.status, record.refundPendingMinor, record.refundedMinor], ["refund_pending", total, 0]);
  });

  await t.test("a failed refund frees its amount, and processed ones are counted", async () => {
    const [big, small, rest] = [...gateway.refunds.values()];
    ok(await shop.deliver(gateway.webhook("refund.failed", { refund: gateway.settleRefund(big.id, "failed") })));
    let record = await shop.money(attempt.number);
    assert.deepEqual([record.refundPendingMinor, record.refundedMinor], [1000, 0]);
    for (const refund of [small, rest]) ok(await shop.deliver(gateway.webhook("refund.processed", { refund: gateway.settleRefund(refund.id) })));
    // The same news again, and older news, change nothing.
    ok(await shop.deliver(gateway.webhook("refund.created", { refund: { ...small, status: "pending" } })));
    record = await shop.money(attempt.number);
    assert.deepEqual([record.status, record.refundPendingMinor, record.refundedMinor], ["partially_refunded", 0, 1000]);
  });

  await t.test("an unknown outcome is looked up, never sent blindly again", async () => {
    const before = gateway.refunds.size;
    gateway.fail("POST", /\/refund$/, "lost");
    const reply = ok(await shop.refund(attempt.number, { amountMinor: 700, reason }), 201);
    assert.equal(reply.status, "reconciliation_required");
    assert.equal((await shop.money(attempt.number)).exception.code, "REFUND_UNCLEAR");
    assert.equal(gateway.refunds.size, before + 1);
    const posts = gateway.made("POST", /\/refund$/);
    await models.PaymentJob.updateMany({ kind: "refund" }, { $set: { status: "due", nextRunAt: new Date(Date.now() - 1000) } });
    await runPaymentJobs({ provider: shop.provider });
    assert.equal(gateway.made("POST", /\/refund$/), posts);
    assert.equal(gateway.refunds.size, before + 1);
    const stored = await models.Refund.findById(reply.id).lean();
    assert.ok(stored.providerRefundId);
    assert.equal(stored.status, "pending");
    assert.equal((await shop.money(attempt.number)).exception, undefined);

    // A refund made in the gateway's dashboard shows up here too.
    const outside = await shop.provider.createRefund({ providerPaymentId: attempt.payment.id, amountMinor: 300, reference: "dashboard-1" });
    ok(await shop.deliver(gateway.webhook("refund.processed", { refund: gateway.settleRefund(outside.providerRefundId) })));
    const list = ok(await shop.admins.request(`/admin/payments/${paymentId}/refunds`)).map((item) => matches("PaymentRefund", item));
    assert.equal(list.at(-1).source, "gateway");
    assert.equal((await shop.money(attempt.number)).refundedMinor, 1300);
  });

  await t.test("a paid order that is cancelled owes its money until staff send it", async () => {
    const bharat = await shop.person("bharat"), second = await shop.paid(bharat);
    const order = await shop.order(second.number);
    const cancelled = ok(await bharat.send("POST", `/orders/${second.number}/cancel`, { version: order.__v }));
    assert.deepEqual([cancelled.status, cancelled.payment.status, cancelled.payment.refundDueMinor], ["cancelled", "captured", second.launch.amountMinor]);
    assert.equal((await shop.money(second.number)).exception.code, "REFUND_DUE");
    assert.equal([...gateway.refunds.values()].filter((refund) => refund.payment_id === second.payment.id).length, 0, "Nothing is returned without a person.");
    await shop.consistent();
  });
});

test("cash is recorded once, and documents show only stored facts", needsMongo, async (t) => {
  const shop = await paymentShop(t, "documents"), { models, gateway } = shop;
  const asha = await shop.person("asha", { recipientName: "आशा वर्मा" }), bharat = await shop.person("bharat");
  const pdf = async (client, path) => {
    const response = await fetch(shop.api.base + path, { headers: { Cookie: [...client.cookies].map((pair) => pair.join("=")).join("; "), Origin: origin } });
    return { status: response.status, type: response.headers.get("content-type"), disposition: response.headers.get("content-disposition"), body: Buffer.from(await response.arrayBuffer()) };
  };

  await t.test("cash on delivery: a summary first, a receipt after the cash is recorded", async () => {
    await asha.add();
    const checkout = await shop.held(asha, await shop.slot({ inHours: 48 }));
    const placed = ok(await asha.steps.order(checkout.id), 201), number = placed.orderNumber;
    const summary = await pdf(asha, `/orders/${number}/invoice`);
    assert.deepEqual([summary.status, summary.type, summary.body.subarray(0, 5).toString()], [200, "application/pdf", "%PDF-"]);
    assert.match(summary.disposition, /^attachment; filename="?FOODBOX-order-summary-FBX-[A-F0-9]{32}\.pdf"?$/);
    assert.equal((await pdf(bharat, `/orders/${number}/invoice`)).status, 404);
    assert.ok((await pdf(asha, `/orders/${number}/invoice`)).body.equals(summary.body), "The same document each time.");

    const act = async (route, body) => ok(await shop.admins.send("POST", `/admin/orders/${number}/${route}`, { ...body, version: (await shop.order(number)).__v }, keyed()));
    await act("transition", { status: "preparing" });
    await act("issue-inventory", {});
    await act("transition", { status: "packed", packingConfirmed: true });
    await act("transition", { status: "out_for_delivery" });
    await act("transition", { status: "delivered" });
    assert.equal((await shop.money(number)).status, "pending_collection", "Delivering is not collecting.");

    const path = `/admin/orders/${number}/cod-collection`, amountMinor = checkout.pricing.totalMinor;
    failed(await asha.send("POST", path, { amountMinor }, keyed()), 403, "FORBIDDEN");
    failed(await shop.admins.send("POST", path, { amountMinor: amountMinor + 1 }, keyed()), 409, "PAYMENT_AMOUNT_MISMATCH");
    const key = randomUUID(), body = { amountMinor, reference: "BOOK-7" };
    const replies = await Promise.all([shop.admins.send("POST", path, body, keyed(key)), shop.admins.send("POST", path, body, keyed(key))]);
    assert.deepEqual(replies.map(({ status }) => status), [200, 200], JSON.stringify(replies.map(({ error }) => error)));
    assert.equal(await models.CodCollection.countDocuments(), 1);
    matches("AdminOrderDetail", replies[0].data);
    const detail = matches("AdminPaymentDetail", await shop.adminRead(`/admin/payments/${await shop.paymentOf(number)}`));
    assert.deepEqual([detail.status, detail.collection.reference, detail.canReconcile], ["collected", "BOOK-7", false]);

    const receipt = await pdf(asha, `/orders/${number}/invoice`);
    assert.match(receipt.disposition, /payment-receipt/);
    assert.equal(await models.Invoice.countDocuments(), 2);

    // Money returned in cash is recorded with its proof, and no gateway is asked.
    failed(await shop.refund(number, { amountMinor: 1000, reason: "One item short" }), 422, "VALIDATION_ERROR");
    const reply = ok(await shop.refund(number, { amountMinor: 1000, reason: "One item short", offlineReference: "UPI-REF-22" }), 201);
    assert.deepEqual([reply.status, reply.channel, gateway.calls.length], ["processed", "offline", 0]);
    assert.equal((await shop.money(number)).status, "partially_refunded");
    assert.equal((await pdf(shop.admins, `/admin/orders/${number}/invoice`)).status, 200);
  });

  await t.test("a later price or name change leaves a document as it was, and a guest gets none", async () => {
    const { orderNumber } = await models.Order.findOne().lean();
    const path = `/orders/${orderNumber}/invoice`, before = await pdf(asha, path);
    const changed = await models.MealKit.collection.updateMany({}, { $set: { name: "Renamed later", "configurations.$[].priceMinor": 999_900 } });
    assert.ok(changed.modifiedCount > 0);
    const after = await pdf(asha, path);
    assert.deepEqual([before.status, after.status], [200, 200]);
    assert.ok(after.body.equals(before.body), "Prices and names come from the order, not the catalogue.");
    assert.equal((await pdf({ cookies: new Map() }, path)).status, 401);
  });

  await t.test("an unpaid online order has no document, and totals come from the records", async () => {
    const attempt = await shop.begin(bharat);
    const reply = await pdf(bharat, `/orders/${attempt.number}/invoice`);
    assert.equal(reply.status, 409);
    assert.match(reply.body.toString(), /DOCUMENT_NOT_AVAILABLE/);
    ok(await shop.verify(bharat, shop.confirmation(attempt.launch, gateway.pay(attempt.launch.providerOrderId))));
    assert.equal((await pdf(bharat, `/orders/${attempt.number}/invoice`)).status, 200);

    const summary = matches("PaymentSummary", await shop.adminRead("/admin/payments/summary"));
    const cash = (await models.Payment.findOne({ method: "cod" }).lean()).capturedMinor;
    assert.deepEqual(
      [summary.online.totalMinor, summary.cod.totalMinor, summary.refundsProcessed.totalMinor, summary.netCollectedMinor, summary.success.ratePercent],
      [attempt.launch.amountMinor, cash, 1000, attempt.launch.amountMinor + cash - 1000, 100],
    );
    failed(await bharat.client.request("/admin/payments"), 403, "FORBIDDEN");
    const found = await shop.adminRead(`/admin/payments?q=${attempt.number.slice(0, 14)}&method=online&status=captured`);
    assert.deepEqual(found.map(({ orderNumber }) => orderNumber), [attempt.number]);
  });
});
