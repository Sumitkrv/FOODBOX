import { Router } from "express";
import { requireRole } from "../middleware/auth.js";
import { requireKey } from "../middleware/operation-key.js";
import { validate } from "../middleware/validate.js";
import { roles } from "../models/user.js";
import { reorderSelections } from "../services/cart.js";
import { placeOrder } from "../services/checkout.js";
import { recordCodCollection } from "../services/cod-collections.js";
import { orderDocument } from "../services/documents.js";
import { paymentStatusView } from "../services/payment-reads.js";
import { cancelOrder, findOrder, issueInventory, orderPayments, resolveException, transitionOrder } from "../services/order-lifecycle.js";
import { listOrders, orderDetails, receiptText } from "../services/order-reads.js";
import { sendData } from "../utils/response.js";
import { noFields } from "../validators/commerce.js";
import * as schema from "../validators/orders.js";
import { codCollection } from "../validators/payments.js";

const params = validate("params", schema.orderParams);
const query = (validator = noFields) => validate("query", validator);
const body = (validator) => validate("body", validator);
const reference = (res) => ({ orderNumber: res.locals.params.number });
const owned = (req, res) => ({ ...reference(res), user: req.auth.user.id });
const download = async (res, order) => {
  const { pdf, filename } = await orderDocument(order);
  res.attachment(filename).type("application/pdf").send(pdf);
};

/** Every query below is limited to the signed-in customer's own orders. */
export function customerOrderRoutes(cookies, config, { provider } = {}) {
  const router = Router();
  router.post("/", requireRole(roles.customer), cookies.csrf, body(schema.placeOrder), requireKey, async (req, res) => {
    const context = { key: res.locals.key, requestId: res.locals.requestId };
    const { created, order } = await placeOrder(req.auth.user.id, res.locals.body, context, config);
    sendData(res.status(created ? 201 : 200), order);
  });
  router.get("/", query(schema.customerOrdersQuery), async (req, res) => {
    const { data, meta } = await listOrders({ ...res.locals.query, user: req.auth.user.id }, config);
    sendData(res, data, meta);
  });
  router.get("/:number", params, query(), async (req, res) => {
    sendData(res, await orderDetails(await findOrder(owned(req, res)), { config }));
  });
  router.get("/:number/timeline", params, query(), async (req, res) => {
    const { orderNumber, status, history, delivery, paymentDueAt } = await orderDetails(await findOrder(owned(req, res)), { payments: [], config });
    sendData(res, { orderNumber, status, history, delivery, paymentDueAt });
  });
  router.get("/:number/payment", params, query(), async (req, res) => {
    sendData(res, await paymentStatusView((await findOrder(owned(req, res)))._id, config, provider));
  });
  router.get("/:number/invoice", params, query(), async (req, res) => download(res, await findOrder(owned(req, res))));
  router.get("/:number/receipt", params, query(), async (req, res) => {
    const order = await findOrder(owned(req, res));
    const [payment] = await orderPayments(order).limit(1);
    res.attachment(`FOODBOX-${order.orderNumber}-receipt.txt`).type("text/plain").send(receiptText(order, payment));
  });
  router.post("/:number/cancel", cookies.csrf, params, body(schema.cancelOrder), async (req, res) => {
    const context = { source: "customer", actor: req.auth.user.id, role: "CUSTOMER", requestId: res.locals.requestId };
    const { order, payments } = await cancelOrder(owned(req, res), res.locals.body, context, config);
    sendData(res, await orderDetails(order, { payments, config }));
  });
  router.post("/:number/reorder", cookies.csrf, params, body(noFields), requireKey, async (req, res) => {
    const order = await findOrder(owned(req, res));
    sendData(res, await reorderSelections(req.auth.user.id, order, res.locals.key));
  });
  return router;
}

/** Behind the administrator check. Each route does one thing: no route writes fields of an order. */
export function adminOrderRoutes(cookies, config) {
  const router = Router();
  const context = (req, res) => ({ source: "admin", actor: req.auth.user.id, role: "ADMIN", key: res.locals.key, requestId: res.locals.requestId });
  const details = async (res, { order, payments }) => sendData(res, await orderDetails(order, { payments, staff: true }));
  const action = (path, validator, work) => router.post(`/:number/${path}`, cookies.csrf, params, body(validator), requireKey, async (req, res) => {
    await details(res, await work(res.locals.params.number, res.locals.body, context(req, res)));
  });

  router.get("/", query(schema.adminOrdersQuery), async (req, res) => {
    const { data, meta } = await listOrders(res.locals.query, config);
    sendData(res, data, meta);
  });
  router.get("/:number", params, query(), async (req, res) => {
    sendData(res, await orderDetails(await findOrder(reference(res)), { staff: true }));
  });
  action("transition", schema.transitionOrder, transitionOrder);
  action("issue-inventory", schema.issueInventory, issueInventory);
  action("cancel", schema.adminCancelOrder, (number, input, by) => cancelOrder({ orderNumber: number }, input, by, config));
  action("resolve-exception", schema.resolveException, resolveException);
  router.get("/:number/invoice", params, query(), async (req, res) => download(res, await findOrder(reference(res))));
  action("cod-collection", codCollection, recordCodCollection);
  return router;
}
