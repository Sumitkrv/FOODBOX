import express, { Router } from "express";
import { optionalSession } from "../middleware/auth.js";
import { requireKey } from "../middleware/operation-key.js";
import { ipRateLimit } from "../middleware/security.js";
import { validate } from "../middleware/validate.js";
import { getCoupon, listCoupons, previewRule, saveCoupon } from "../services/admin-coupons.js";
import { activeCart, addBox, addToCart, cartView, editBox, editCart, mergeCart, previewCart } from "../services/cart.js";
import { getWishlist, moveWish, removeWish, saveWish, wishedProducts } from "../services/wishlist.js";
import { sendData } from "../utils/response.js";
import * as schema from "../validators/commerce.js";
import * as boxes from "../validators/subscriptions.js";

const body = (value) => validate("body", value);
const params = validate("params", schema.params);
const query = (value = schema.noFields) => validate("query", value);

const minute = 60_000;

export function commerceRoutes(cookies, authenticate, database, { limitScale = 1 } = {}) {
  const router = Router();
  const protect = [database, authenticate];
  const userId = (req) => req.auth.user.id;

  const cart = Router();
  // A whole cart is larger than other requests. The limit is checked before the body is read.
  const wholeCart = express.json({ limit: "96kb" });
  // Counts only codes that do not exist or cannot be used, so ordinary shopping never reaches it.
  const guessLimit = ipRateLimit(15 * limitScale, 15 * minute, "Too many coupon attempts. Try again in a few minutes.", {
    skipSuccessfulRequests: true, requestWasSuccessful: (req, res) => !res.locals.couponGuess && res.statusCode !== 429,
    onLimit: (req) => req.securityEvent("COUPON_GUESSING", { ...(req.auth && { user: userId(req) }) }),
  });
  const couponContext = (res) => ({ refused: (reason) => { if (reason === "UNAVAILABLE") res.locals.couponGuess = true; } });
  const guardCoupon = (req, res, next) => res.locals.body.couponCode ? guessLimit(req, res, next) : next();

  cart.post("/preview", ipRateLimit(120 * limitScale, minute), database, optionalSession(cookies), cookies.csrf, wholeCart, body(schema.cartPreview), guardCoupon, async (req, res) => {
    sendData(res, await previewCart(res.locals.body, req.auth?.user.id, couponContext(res)));
  });
  cart.use(...protect);
  cart.get("/", query(), async (req, res) => sendData(res, await cartView(await activeCart(userId(req)), userId(req))));
  cart.post("/items", cookies.csrf, body(schema.cartItem), requireKey, async (req, res) => {
    sendData(res, await addToCart(userId(req), res.locals.body, res.locals.key));
  });
  cart.post("/boxes", cookies.csrf, body(boxes.cartBox), requireKey, async (req, res) => {
    sendData(res, await addBox(userId(req), res.locals.body, res.locals.key));
  });
  const box = validate("params", boxes.byBox);
  cart.patch("/boxes/:boxId", cookies.csrf, box, body(boxes.cartBoxChange), async (req, res) => {
    sendData(res, await editBox(userId(req), res.locals.params.boxId, res.locals.body));
  });
  cart.delete("/boxes/:boxId", cookies.csrf, box, body(boxes.cartVersion), async (req, res) => {
    sendData(res, await editBox(userId(req), res.locals.params.boxId, { ...res.locals.body, operation: "remove" }));
  });
  cart.post("/merge", ipRateLimit(20 * limitScale, minute), cookies.csrf, wholeCart, body(schema.cartMerge), requireKey, async (req, res) => {
    sendData(res, await mergeCart(userId(req), res.locals.body, res.locals.key));
  });
  const edit = (operation) => async (req, res) => {
    sendData(res, await editCart(userId(req), { ...res.locals.body, ...res.locals.params, operation }, couponContext(res)));
  };
  const line = validate("params", schema.lineParams);
  cart.patch("/items/:lineId", cookies.csrf, line, body(schema.cartChange), edit("change"));
  cart.delete("/items/:lineId", cookies.csrf, line, body(schema.cartVersion), edit("remove"));
  cart.post("/items/:lineId/save", cookies.csrf, line, body(schema.cartVersion), edit("set-aside"));
  cart.delete("/", cookies.csrf, body(schema.cartVersion), edit("clear"));
  cart.post("/coupon", guessLimit, cookies.csrf, body(schema.cartCoupon), edit("apply-coupon"));
  cart.delete("/coupon", cookies.csrf, body(schema.cartVersion), edit("remove-coupon"));
  router.use("/cart", cart);

  const wishlist = Router();
  wishlist.use(...protect);
  const product = validate("params", schema.productParams), productId = (res) => res.locals.params.productId;
  wishlist.get("/", query(schema.wishlistQuery), async (req, res) => {
    const { data, meta } = await getWishlist(userId(req), res.locals.query);
    sendData(res, data, meta);
  });
  wishlist.get("/ids", query(), async (req, res) => sendData(res, await wishedProducts(userId(req))));
  wishlist.put("/items/:productId", cookies.csrf, product, async (req, res) => {
    await saveWish(userId(req), productId(res));
    sendData(res, { saved: true });
  });
  wishlist.delete("/items/:productId", cookies.csrf, product, async (req, res) => {
    await removeWish(userId(req), productId(res));
    sendData(res, { saved: false });
  });
  wishlist.post("/items/:productId/move", cookies.csrf, product, body(schema.moveWishlist), async (req, res) => {
    sendData(res, await moveWish(userId(req), productId(res), res.locals.body));
  });
  router.use("/wishlist", wishlist);
  return router;
}

export function commerceAdminRoutes(cookies) {
  const router = Router();
  const context = (req, res) => ({ actor: req.auth.user.id, requestId: res.locals.requestId });
  router.get("/coupons", query(schema.couponQuery), async (req, res) => {
    const { data, meta } = await listCoupons(res.locals.query);
    sendData(res, data, meta);
  });
  router.post("/coupons/preview", cookies.csrf, body(schema.couponPreview), (req, res) => sendData(res, previewRule(res.locals.body)));
  router.get("/coupons/:id", params, query(), async (req, res) => sendData(res, await getCoupon(res.locals.params.id)));
  router.post("/coupons", cookies.csrf, body(schema.couponCreate), async (req, res) => {
    sendData(res.status(201), await saveCoupon(null, res.locals.body, context(req, res)));
  });
  router.patch("/coupons/:id", cookies.csrf, params, body(schema.couponUpdate), async (req, res) => {
    sendData(res, await saveCoupon(res.locals.params.id, res.locals.body, context(req, res)));
  });
  router.delete("/coupons/:id", cookies.csrf, params, body(schema.cartVersion), async (req, res) => {
    sendData(res, await saveCoupon(res.locals.params.id, { ...res.locals.body, state: "archived" }, context(req, res)));
  });
  return router;
}
