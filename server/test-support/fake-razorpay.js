/*
 * A stand-in for Razorpay, for tests only. It answers the REST calls that FOODBOX makes, at the level of
 * `fetch`, so that the real adapter runs and no request leaves the machine. It follows the documented
 * shapes, and it is not proof that the integration works with the real gateway.
 */
import { createHmac, randomUUID } from "node:crypto";

export const testSettings = Object.freeze({
  PAYMENTS_ONLINE_ENABLED: "true", RAZORPAY_KEY_ID: "rzp_test_FakeKey000001",
  RAZORPAY_KEY_SECRET: "fake-key-secret-for-tests", RAZORPAY_WEBHOOK_SECRET: "fake-webhook-secret-for-tests",
});

const hmac = (secret, value) => createHmac("sha256", secret).update(value).digest("hex");
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refused = (description, status = 400) => reply(status, { error: { code: "BAD_REQUEST_ERROR", description } });
const seconds = () => Math.floor(Date.now() / 1000);

export function fakeRazorpay() {
  const orders = new Map(), payments = new Map(), refunds = new Map(), idempotency = new Map(), plans = new Map(), subscriptions = new Map(), invoices = new Map(), calls = [];
  let faults = [], count = 0;
  const identifier = (prefix) => `${prefix}_Fake${String(count += 1).padStart(10, "0")}`;

  const listOf = (items) => reply(200, { entity: "collection", count: items.length, items });
  const paymentsOf = (order) => [...payments.values()].filter((payment) => payment.order_id === order);

  function handle(method, path, query, body, headers) {
    let match;
    if (method === "POST" && path === "/orders") {
      if ([...orders.values()].some((order) => order.receipt === body.receipt)) return refused("Duplicate request. This request has already been processed.");
      const order = { id: identifier("order"), entity: "order", amount: body.amount, currency: body.currency, receipt: body.receipt, status: "created", created_at: seconds() };
      orders.set(order.id, order);
      return reply(200, order);
    }
    if (method === "GET" && path === "/orders") return listOf([...orders.values()].filter((order) => order.receipt === query.get("receipt")));
    if (method === "GET" && (match = path.match(/^\/orders\/([^/]+)\/payments$/))) return listOf(paymentsOf(match[1]));
    if (method === "GET" && (match = path.match(/^\/payments\/([^/]+)$/))) {
      return payments.has(match[1]) ? reply(200, payments.get(match[1])) : refused("The id provided does not exist.");
    }
    if (method === "POST" && (match = path.match(/^\/payments\/([^/]+)\/refund$/))) {
      const key = headers["X-Refund-Idempotency"];
      if (idempotency.has(key)) return reply(200, refunds.get(idempotency.get(key)));
      const payment = payments.get(match[1]);
      if (!payment || !payment.captured) return refused("The payment status should be captured for action to be taken.");
      const returned = [...refunds.values()].filter((refund) => refund.payment_id === payment.id && refund.status !== "failed").reduce((sum, { amount }) => sum + amount, 0);
      if (returned + body.amount > payment.amount) return refused("The refund amount provided is greater than amount captured.");
      const refund = { id: identifier("rfnd"), entity: "refund", amount: body.amount, currency: payment.currency, payment_id: payment.id, receipt: body.receipt, status: "pending", created_at: seconds() };
      refunds.set(refund.id, refund);
      idempotency.set(key, refund.id);
      return reply(200, refund);
    }
    if (method === "GET" && (match = path.match(/^\/refunds\/([^/]+)$/))) return refunds.has(match[1]) ? reply(200, refunds.get(match[1])) : refused("The id provided does not exist.");
    if (method === "GET" && (match = path.match(/^\/payments\/([^/]+)\/refunds$/))) return listOf([...refunds.values()].filter((refund) => refund.payment_id === match[1]));
    if (method === "POST" && path === "/plans") {
      const plan = { id: identifier("plan"), entity: "plan", period: body.period, interval: body.interval, item: body.item, created_at: seconds() };
      plans.set(plan.id, plan);
      return reply(200, plan);
    }
    if (method === "POST" && path === "/subscriptions") {
      if (!plans.has(body.plan_id)) return refused("The plan id provided does not exist.");
      const sub = {
        id: identifier("sub"), entity: "subscription", plan_id: body.plan_id, status: "created",
        total_count: body.total_count, paid_count: 0, start_at: body.start_at, charge_at: body.start_at,
        short_url: `https://rzp.io/i/${identifier("lnk")}`, notes: body.notes ?? {}, created_at: seconds(),
      };
      subscriptions.set(sub.id, sub);
      return reply(200, sub);
    }
    if (method === "GET" && path === "/subscriptions") {
      const planId = query.get("plan_id");
      const items = [...subscriptions.values()].filter((sub) => !planId || sub.plan_id === planId);
      return listOf(items);
    }
    if (method === "GET" && (match = path.match(/^\/subscriptions\/([^/]+)$/))) {
      return subscriptions.has(match[1]) ? reply(200, subscriptions.get(match[1])) : refused("The id provided does not exist.", 404);
    }
    if (method === "POST" && (match = path.match(/^\/subscriptions\/([^/]+)\/(cancel|pause|resume)$/))) {
      const sub = subscriptions.get(match[1]);
      if (!sub) return refused("The id provided does not exist.", 404);
      if (match[2] === "pause") {
        if (sub.status !== "active") return refused("Subscription cannot be paused in its current state.");
        sub.status = "paused";
      } else if (match[2] === "resume") {
        if (sub.status !== "paused") return refused("Subscription cannot be resumed in its current state.");
        sub.status = "active";
      } else {
        sub.status = "cancelled";
      }
      return reply(200, sub);
    }
    if (method === "GET" && path === "/invoices") {
      const subId = query.get("subscription_id");
      return listOf([...invoices.values()].filter((inv) => !subId || inv.subscription_id === subId));
    }
    return refused("no Route matched with those values", 404);
  }

  const fake = {
    orders, payments, refunds, plans, subscriptions, invoices, calls,
    /** How often a route was called, such as `made("POST", /^\/orders$/)`. */
    made: (method, pattern) => calls.filter((call) => call.method === method && pattern.test(call.path)).length,
    async fetch(url, { method = "GET", headers = {}, body } = {}) {
      const { pathname, searchParams, host } = new URL(url);
      if (host !== "api.razorpay.com") throw new Error("The fake gateway answers for api.razorpay.com only.");
      const path = pathname.replace(/^\/v1/, ""), data = body && JSON.parse(body);
      calls.push({ method, path, body: data, headers });
      const expected = `Basic ${Buffer.from(`${testSettings.RAZORPAY_KEY_ID}:${testSettings.RAZORPAY_KEY_SECRET}`).toString("base64")}`;
      if (headers.Authorization !== expected) return refused("The api key provided is invalid.", 401);
      const fault = faults.find((entry) => entry.method === method && entry.path.test(path));
      if (fault) {
        faults = faults.filter((entry) => entry !== fault);
        // `lost`: the gateway does the work, and the answer never arrives.
        if (fault.kind === "lost") handle(method, path, searchParams, data, headers);
        if (fault.kind === "lost" || fault.kind === "network") throw new TypeError("fetch failed");
        return refused(fault.description ?? "Refused by the test.", fault.status);
      }
      return handle(method, path, searchParams, data, headers);
    },
    /** Makes the next matching call fail: `network`, `lost`, or `status`. */
    fail: (method, path, kind = "network", extra = {}) => faults.push({ method, path, kind, ...extra }),
    /** A try of a customer to pay an order. Returns the gateway's payment record. */
    pay(orderId, { status = "captured", amount, currency = "INR", method = "upi" } = {}) {
      const order = orders.get(orderId);
      const payment = {
        id: identifier("pay"), entity: "payment", amount: amount ?? order.amount, currency, status, order_id: orderId, method, captured: status === "captured",
        amount_refunded: 0, created_at: seconds(), ...(status === "failed" && { error_code: "BAD_REQUEST_ERROR", error_reason: "payment_failed" }),
        // Present at the real gateway, and never stored by FOODBOX.
        email: "payer@example.test", contact: "+919999999999", vpa: "payer@upi",
      };
      payments.set(payment.id, payment);
      order.status = status === "captured" ? "paid" : "attempted";
      return payment;
    },
    capture(paymentId) {
      Object.assign(payments.get(paymentId), { status: "captured", captured: true });
      return payments.get(paymentId);
    },
    settleRefund(refundId, status = "processed") {
      Object.assign(refunds.get(refundId), { status });
      return refunds.get(refundId);
    },
    /** What Checkout hands to the browser after a payment. */
    signature: (orderId, paymentId) => hmac(testSettings.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`),
    /** What Checkout hands to the browser after authorising a subscription. */
    subscriptionSignature: (subscriptionId, paymentId) => hmac(testSettings.RAZORPAY_KEY_SECRET, `${paymentId}|${subscriptionId}`),
    /** Simulates a recurring charge invoice and payment for a subscription. */
    chargeSubscription(subscriptionId, { status = "captured", amount, billingStart = seconds(), currency = "INR" } = {}) {
      const sub = subscriptions.get(subscriptionId), plan = plans.get(sub.plan_id);
      const charged = amount ?? plan.item.amount;
      const order = { id: identifier("order"), entity: "order", amount: charged, currency, receipt: identifier("rcpt"), status: status === "captured" ? "paid" : "attempted", created_at: seconds() };
      orders.set(order.id, order);
      const payment = {
        id: identifier("pay"), entity: "payment", amount: charged, currency, status, order_id: order.id, method: "card",
        captured: status === "captured", amount_refunded: 0, created_at: seconds(),
      };
      payments.set(payment.id, payment);
      const invoice = {
        id: identifier("inv"), entity: "invoice", subscription_id: subscriptionId, order_id: order.id, payment_id: payment.id,
        status: status === "captured" ? "paid" : "issued", amount: charged, amount_paid: status === "captured" ? charged : 0,
        currency, billing_start: billingStart, billing_end: billingStart + 6 * 86_400,
      };
      invoices.set(invoice.id, invoice);
      if (status === "captured") {
        sub.status = "active";
        sub.paid_count += 1;
      }
      return { order, payment, invoice };
    },
    /** A signed webhook as the gateway sends it. */
    webhook(event, entities, { eventId = `evt_${randomUUID().replaceAll("-", "")}`, secret = testSettings.RAZORPAY_WEBHOOK_SECRET } = {}) {
      const body = JSON.stringify({
        entity: "event", account_id: "acc_FakeAccount", event, contains: Object.keys(entities), created_at: seconds(),
        payload: Object.fromEntries(Object.entries(entities).map(([name, entity]) => [name, { entity }])),
      });
      return { body, headers: { "Content-Type": "application/json", "X-Razorpay-Signature": hmac(secret, body), "X-Razorpay-Event-Id": eventId } };
    },
  };
  return fake;
}
