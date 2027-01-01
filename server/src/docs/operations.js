import * as accountForms from "../validators/account.js";
import * as adminForms from "../validators/admin-catalog.js";
import * as adminOpsForms from "../validators/admin-ops.js";
import * as authForms from "../validators/auth.js";
import * as catalogForms from "../validators/catalog.js";
import * as commerceForms from "../validators/commerce.js";
import * as deliveryForms from "../validators/delivery.js";
import * as deliveryOpsForms from "../validators/delivery-ops.js";
import * as engagementForms from "../validators/engagement.js";
import * as stockForms from "../validators/inventory.js";
import * as orderForms from "../validators/orders.js";
import * as paymentForms from "../validators/payments.js";
import * as subscriptionForms from "../validators/subscriptions.js";

// One entry per route under /api/v1. `data` names a schema in responses.js, in an array for lists.
const { params: byId, cartVersion } = commerceForms;
const { slugParams } = catalogForms;
const { orderParams } = orderForms;
const { byCycle, byBox } = subscriptionForms;
const addErrors = ["PRODUCT_NOT_FOUND", "PRODUCT_CHANGED", "INVALID_SELECTION", "STOCK_UNAVAILABLE", "STOCK_UNKNOWN", "QUANTITY_LIMIT", "CART_LIMIT"];
const keyErrors = ["INVALID_IDEMPOTENCY_KEY", "IDEMPOTENCY_CONFLICT"];
const orderErrors = ["NOT_FOUND", "ORDER_CHANGED", "INVALID_ORDER_TRANSITION", "IDEMPOTENCY_CONFLICT", "INVALID_IDEMPOTENCY_KEY", "TOO_BUSY", "TRANSACTIONS_UNAVAILABLE"];
const checkoutErrors = [
  "FORBIDDEN", "CART_CHANGED", "CART_REVIEW_REQUIRED", "EMPTY_CART", "ADDRESS_NOT_FOUND", "NOT_SERVICEABLE", "DELIVERY_PAUSED", "SLOT_UNAVAILABLE",
  "STOCK_UNAVAILABLE", "STOCK_UNKNOWN", "INVALID_COUPON", "MINIMUM_ORDER", "CHECKOUT_NOT_CONFIGURED",
];
const gatewayErrors = ["PAYMENT_METHOD_UNAVAILABLE", "PAYMENT_PROVIDER_UNAVAILABLE", "PAYMENT_CONFIGURATION_INVALID"];
const deliveryErrors = ["NOT_FOUND", "CATALOGUE_CHANGED", "CHECKOUTS_ACTIVE"];
const editErrors = ["CATALOGUE_CHANGED", "RECORD_IN_USE", "CONFLICT"];
const productErrors = ["CATALOGUE_CHANGED", "CONFLICT", "PRODUCT_ARCHIVED", "PUBLICATION_BLOCKED", "CONFIGURATION_RESERVED"];
const stockErrors = ["INVALID_IDEMPOTENCY_KEY", "IDEMPOTENCY_CONFLICT", "TOO_BUSY", "TRANSACTIONS_UNAVAILABLE"];
const subscriptionErrors = [
  "FORBIDDEN", "SUBSCRIPTION_NOT_FOUND", "SUBSCRIPTION_CHANGED", "INVALID_SUBSCRIPTION_STATE", "PROVIDER_ACTION_UNSUPPORTED",
  "SUBSCRIPTIONS_UNAVAILABLE", "PAYMENT_IN_PROGRESS", "TRANSACTIONS_UNAVAILABLE",
];

function group(tag, access, entries) {
  return entries.map(([method, path, summary, rest]) => ({ tag, access, method, path, summary, ...rest }));
}

function managed(path, one, Data, { create, update }) {
  const name = one.replace(/^an? /, "");
  return [
    ["get", path, `List and search ${name}s`.replace("ys", "ies"), { query: adminForms.recordListQuery, data: [Data], paging: "pages" }],
    ["post", path, `Create ${one}`, { body: create, status: 201, data: Data, errors: ["CONFLICT"] }],
    ["get", `${path}/:id`, `Read ${one} and what uses it`, { params: byId, data: Data, errors: ["NOT_FOUND"] }],
    ["patch", `${path}/:id`, `Change ${one}`, { params: byId, body: update, data: Data, errors: ["NOT_FOUND", ...editErrors], description: "Send the version and only the fields that change. `null` clears an optional field." }],
    ["delete", `${path}/:id`, `Archive ${one}`, { params: byId, body: adminForms.versionBody, data: Data, errors: ["NOT_FOUND", ...editErrors], description: "Nothing is deleted. It answers RECORD_IN_USE while a published product depends on the record." }],
  ];
}

export const operations = [
  ...group("Health", "public", [
    ["get", "/health", "Summarise the API state", { data: "Health", description: "Always answers 200 while the process runs. Use `/health/ready` for hosting checks." }],
    ["get", "/health/live", "Check that the process is running", { data: "Liveness" }],
    ["get", "/health/ready", "Check that the database answers", { data: "Readiness", errors: ["DATABASE_UNAVAILABLE"] }],
  ]),
  ...group("Catalogue", "public", [
    ["get", "/categories", "List published categories", { data: ["Category"] }],
    ["get", "/products", "Search, filter, and sort published products", {
      query: catalogForms.productListQuery, data: ["Product"], paging: "catalogue",
      description: "Groups of filters are combined with AND, and values inside a group with OR. Repeat a parameter to send several values. Serving size and price must hold for the same variant. `excludeAllergen` also leaves out products whose allergen list has not been reviewed, and is not a safety guarantee.",
    }],
    ["get", "/products/suggestions", "Suggest products and categories while typing", { query: catalogForms.suggestionQuery, data: "Suggestions" }],
    ["get", "/products/collections", "List ready-made filters that match at least one product", { data: ["Collection"] }],
    ["get", "/products/:slug", "Read a published product", { params: slugParams, data: "ProductDetail", errors: ["PRODUCT_NOT_FOUND"] }],
    ["get", "/products/:slug/related", "List similar published products", { params: slugParams, query: catalogForms.relatedQuery, data: ["RelatedProduct"], errors: ["PRODUCT_NOT_FOUND"] }],
    ["get", "/products/:slug/reviews", "List published reviews", { params: slugParams, query: catalogForms.reviewPageQuery, data: ["Review"], paging: "cursor", errors: ["PRODUCT_NOT_FOUND"] }],
    ["post", "/products/:slug/quote", "Price a selection", {
      params: slugParams, body: catalogForms.quoteBody, data: "ProductQuote", errors: ["PRODUCT_NOT_FOUND", "PRODUCT_CHANGED", "INVALID_SELECTION"],
      description: "Changes nothing. The price is valid now only: the cart and checkout calculate it again. `productRevision` comes from the product, and an old one answers PRODUCT_CHANGED.",
    }],
    ["post", "/products/:slug/availability", "Check whether a selection can be made right now", {
      params: slugParams, body: catalogForms.availabilityBody, data: "Availability", errors: ["PRODUCT_NOT_FOUND", "PRODUCT_CHANGED", "INVALID_SELECTION"],
      description: "Works out the ingredients of the selection and compares them with the usable batches. It reserves nothing, and the answer is true only at `checkedAt`. UNKNOWN means that the records are incomplete or cannot be read. No stock quantity is part of the reply.",
    }],
    ["get", "/plans", "List published subscription plans", { query: catalogForms.pageQuery, data: ["Plan"], paging: "cursor" }],
  ]),
  ...group("Weekly menus and boxes", "public", [
    ["get", "/menus/weeks", "List published weekly menus", { query: subscriptionForms.weeksQuery, data: ["MenuWeek"], description: "This week and upcoming published weeks. With a PIN code, area-specific menus override general ones." }],
    ["get", "/menus/weeks/:id", "Read one published weekly menu with its meals", { params: byId, data: "MenuWeekDetail", errors: ["MENU_NOT_FOUND"] }],
    ["get", "/box-plans", "List published meal box plans", { data: ["BoxPlan"] }],
    ["get", "/box-plans/options", "See whether subscriptions and billing modes are available", { data: "SubscriptionOptions" }],
    ["post", "/boxes/quote", "Price and validate a meal box choice", {
      body: subscriptionForms.boxQuote, data: "BoxQuote", errors: ["PLAN_NOT_FOUND", "MENU_NOT_FOUND", "MENU_CLOSED", "PLAN_NOT_SUBSCRIBABLE"],
      description: "Reads only and reserves nothing. Delivery and tax appear when a serviceable PIN code is given and tax settings exist.",
    }],
  ]),
  ...group("Delivery", "public", [
    ["get", "/delivery/serviceability", "Check whether FOODBOX delivers to a PIN code", { query: deliveryForms.pinQuery, data: "Serviceability", errors: ["INVALID_PIN"], description: "Only the active areas that an administrator set up count. It reserves nothing." }],
    ["get", "/delivery/slots", "List the bookable dates, and the windows of one date", { query: deliveryForms.slotQuery, data: "DeliveryOptions", errors: ["INVALID_PIN", "INVALID_WINDOW"], description: "Without `date` it lists the dates only. Places are never counted in the reply. It reserves nothing." }],
  ]),
  ...group("Accounts", "public", [
    ["get", "/auth/options", "See which sign-in options are set up", { data: "SignInOptions" }],
    ["get", "/auth/csrf", "Get a CSRF token", { data: "Csrf" }],
    ["post", "/auth/register", "Create a customer account", {
      body: authForms.register, status: 202, data: "Message", errors: ["EMAIL_UNAVAILABLE", "WEAK_PASSWORD"], limits: { address: "register", account: ["email"] },
      description: "The reply is the same whether or not the email already has an account. Roles and account status are refused as unknown fields.",
    }],
    ["post", "/auth/login", "Sign in", {
      body: authForms.login, data: "SignIn", errors: ["INVALID_CREDENTIALS", "EMAIL_NOT_VERIFIED"], limits: { address: "login", account: ["loginHere", "login"] },
      description: "Sets HttpOnly cookies. No token appears in the reply. With `remember`, the session outlasts the browser.",
    }],
    ["post", "/auth/refresh", "Renew the session and replace the refresh token", {
      data: "Session", errors: ["AUTH_REQUIRED", "SESSION_REVOKED", "SESSION_ROTATED"], limits: { address: "refresh" },
      description: "Reusing a replaced token ends that device's session. Within 10 seconds of the replacement it answers SESSION_ROTATED instead, because another tab was faster.",
    }],
    ["post", "/auth/logout", "Sign out on this device", { data: "Message", description: "Can be repeated safely." }],
    ["post", "/auth/resend-verification", "Send a new verification link", {
      body: authForms.emailRequest, status: 202, data: "Message", errors: ["EMAIL_UNAVAILABLE"], limits: { address: "emailLink", account: ["email"] },
      description: "A new link replaces the previous one. Requests within a minute of the last link send nothing.",
    }],
    ["post", "/auth/verify-email", "Verify an email", {
      body: authForms.emailVerification, data: "Message", errors: ["INVALID_LINK", "PASSWORD_REQUIRED", "WEAK_PASSWORD"], limits: { address: "verify" },
      description: "Send only the token from the browser that registered. Any other browser gets PASSWORD_REQUIRED and must send the password to use.",
    }],
    ["post", "/auth/forgot-password", "Ask for a password reset link", {
      body: authForms.emailRequest, status: 202, data: "Message", errors: ["EMAIL_UNAVAILABLE"], limits: { address: "emailLink", account: ["email"] },
      description: "The reply is the same whether or not the account exists.",
    }],
    ["post", "/auth/reset-password", "Set a new password from a link", {
      body: authForms.passwordReset, data: "Message", errors: ["INVALID_LINK", "WEAK_PASSWORD"], limits: { address: "reset" },
      description: "Signs out every device and does not sign in.",
    }],
    ["get", "/auth/google", "Start Google sign-in", {
      query: authForms.googleStart, redirect: true, status: 303, errors: ["GOOGLE_UNAVAILABLE"], limits: { address: "google" },
      description: "Open this address in the browser. It redirects to Google.",
    }],
    ["get", "/auth/google/callback", "Finish Google sign-in", {
      redirect: true, status: 303, errors: ["GOOGLE_UNAVAILABLE"], limits: { address: "google" },
      description: "Google returns the browser here. Every outcome redirects to a page of the website. Creates CUSTOMER accounts only, and never opens an existing account because the email matches.",
    }],
  ]),
  ...group("Accounts", "signed-in", [
    ["post", "/auth/logout-all", "Sign out on every device", { data: "Message" }],
    ["get", "/auth/sessions", "List own signed-in devices", { data: ["DeviceSession"] }],
    ["delete", "/auth/sessions/:sessionId", "Sign out one of your own devices", { params: authForms.sessionParams, data: "Message", errors: ["SESSION_NOT_FOUND"] }],
    ["post", "/auth/change-password", "Change the password", {
      body: authForms.passwordChange, data: "Message", errors: ["INVALID_CREDENTIALS", "PASSWORD_NOT_SET", "WEAK_PASSWORD"], limits: { address: "change", account: ["change"] },
      description: "Signs out every device, including this one.",
    }],
    ["post", "/auth/google/link", "Start linking a Google account", { data: "RedirectTarget", errors: ["GOOGLE_UNAVAILABLE", "GOOGLE_ALREADY_LINKED"], limits: { address: "google" } }],
    ["post", "/auth/reauthenticate", "Confirm your password for sensitive account actions", { body: accountForms.reauthenticate, data: "ReauthProof", errors: ["INVALID_CREDENTIALS", "PASSWORD_NOT_SET"] }],
    ["post", "/auth/email-change/request", "Request a verified login email change", { body: accountForms.emailChangeRequest, status: 202, data: "EmailChangeAccepted", errors: ["REAUTH_REQUIRED", "EMAIL_UNAVAILABLE", "CONFLICT"] }],
    ["post", "/auth/email-change/confirm", "Confirm a login email change token", { access: "public", body: accountForms.emailChangeConfirm, data: "Message", errors: ["INVALID_LINK", "CONFLICT"] }],
    ["get", "/auth/me", "Read the signed-in user", { data: "Session" }],
    ["get", "/me", "Read the signed-in user", { data: "Session" }],
    ["get", "/users/me/dashboard", "Read bounded customer account dashboard summary", { data: "Dashboard" }],
    ["get", "/users/me/payments", "List own payment history", { query: accountForms.paymentsQuery, data: ["CustomerPayment"], paging: "pages" }],
    ["get", "/users/me/preferences", "Read own meal shopping preferences", { data: "Preferences" }],
    ["patch", "/users/me/preferences", "Update own meal shopping preferences", { body: accountForms.preferencesUpdate, data: "Preferences", errors: ["CONFLICT"] }],
    ["get", "/users/me/recommendations", "List transparent rule-based meal recommendations", { data: "Recommendations" }],
    ["get", "/users/me/communication-preferences", "Read own communication consent preferences", { data: "CommunicationPreferences" }],
    ["patch", "/users/me/communication-preferences", "Update own communication consent preferences", { body: accountForms.communicationUpdate, data: "CommunicationPreferences", errors: ["CONFLICT"] }],
    ["post", "/users/me/data-exports", "Create an owner-scoped personal data export", { body: accountForms.noBody, status: 201, data: "DataExport", errors: ["REAUTH_REQUIRED", "FEATURE_UNAVAILABLE"] }],
    ["get", "/users/me/data-exports/:id", "Check status of an own data export", { params: byId, data: "DataExport", errors: ["NOT_FOUND"] }],
    ["get", "/users/me/data-exports/:id/download", "Download an own ready data export JSON", { params: byId, text: true, errors: ["NOT_FOUND", "DOCUMENT_NOT_AVAILABLE"] }],
    ["get", "/users/me/closure-requests/current", "Read current account closure request", { data: "ClosureRequest" }],
    ["post", "/users/me/closure-requests", "Request account closure with dependency check", { body: accountForms.closureRequest, status: 201, data: "ClosureRequest", errors: ["REAUTH_REQUIRED", "FEATURE_UNAVAILABLE", "CONFLICT"] }],
    ["post", "/users/me/closure-requests/:id/cancel", "Cancel an open account closure request", { params: byId, body: accountForms.noBody, data: "ClosureRequest", errors: ["NOT_FOUND"] }],
    ["patch", "/users/me", "Change your own name or phone", { body: authForms.profileUpdate, data: "Session", description: "Email, role, and account status cannot be changed here." }],
  ]),
  ...group("Cart", "guest", [
    ["post", "/cart/preview", "Check and price a cart that lives in the browser", {
      body: commerceForms.cartPreview, data: "CartPreview",
      description: "Reads only: it saves nothing, reserves nothing, and uses no coupon. A line that cannot be ordered stays in the reply with its reason. The accepted amounts are compared with the current prices and never used as prices.",
    }],
  ]),
  ...group("Cart", "signed-in", [
    ["get", "/cart", "Read the cart", { data: "Cart", description: "Every line is priced and checked against the stock again. Nothing is reserved." }],
    ["post", "/cart/items", "Add a meal kit", {
      body: commerceForms.cartItem, data: "Cart", idempotent: "cart", errors: [...addErrors, ...keyErrors],
      description: "The same kit, serving size, and extras join one line. With `productRevision`, an outdated product page answers PRODUCT_CHANGED.",
    }],
    ["post", "/cart/boxes", "Add a validated meal box to the cart", {
      body: subscriptionForms.cartBox, data: "Cart", idempotent: "cart", errors: ["PLAN_NOT_FOUND", "MENU_NOT_FOUND", "MENU_CLOSED", "INVALID_BOX", "CART_LIMIT", ...keyErrors],
      description: "The whole box is checked under the active plan and weekly menu. Nothing is reserved.",
    }],
    ["patch", "/cart/boxes/:boxId", "Replace a cart box or accept its current price", {
      params: byBox, body: subscriptionForms.cartBoxChange, data: "Cart", errors: ["CART_CHANGED", "CART_BOX_NOT_FOUND", "CART_LINE_CHANGED", "PLAN_NOT_FOUND", "MENU_NOT_FOUND", "MENU_CLOSED", "INVALID_BOX"],
    }],
    ["delete", "/cart/boxes/:boxId", "Remove a meal box from the cart", { params: byBox, body: subscriptionForms.cartVersion, data: "Cart", errors: ["CART_CHANGED", "CART_BOX_NOT_FOUND"] }],
    ["patch", "/cart/items/:lineId", "Change a line", {
      params: commerceForms.lineParams, body: commerceForms.cartChange, data: "Cart", errors: ["CART_CHANGED", "CART_LINE_NOT_FOUND", "CART_LINE_CHANGED", ...addErrors.filter((code) => code !== "CART_LIMIT")],
      description: "A new choice that equals another line joins it. `accept` agrees to the current price and content, and answers CART_LINE_CHANGED when they moved again.",
    }],
    ["delete", "/cart/items/:lineId", "Remove a line", { params: commerceForms.lineParams, body: cartVersion, data: "Cart", errors: ["CART_CHANGED", "CART_LINE_NOT_FOUND"] }],
    ["post", "/cart/items/:lineId/save", "Move a line to the wishlist with its choice", { params: commerceForms.lineParams, body: cartVersion, data: "Cart", errors: ["CART_CHANGED", "CART_LINE_NOT_FOUND", "KIT_NOT_FOUND", "WISHLIST_LIMIT"] }],
    ["delete", "/cart", "Empty the cart", { body: cartVersion, data: "Cart", errors: ["CART_CHANGED"] }],
    ["post", "/cart/merge", "Bring a guest cart into the customer's cart", {
      body: commerceForms.cartMerge, data: "CartMerge", idempotent: "cart", errors: keyErrors,
      description: "Quantities of the same choice are added. A selection comes in completely or is rejected with a reason. Repeating the same key and body returns the first results and adds nothing.",
    }],
    ["post", "/cart/coupon", "Apply a coupon", { body: commerceForms.cartCoupon, data: "Cart", errors: ["CART_CHANGED", "EMPTY_CART", "INVALID_COUPON"], description: "One coupon per cart. It is checked again on every read and at the checkout, and it counts as used only with an order." }],
    ["delete", "/cart/coupon", "Remove the coupon", { body: cartVersion, data: "Cart", errors: ["CART_CHANGED"] }],
  ]),
  ...group("Customer", "signed-in", [
    ["get", "/users/me/addresses", "List saved addresses", { data: ["Address"], description: "The default address comes first." }],
    ["get", "/users/me/addresses/:id", "Read an address", { params: byId, data: "Address", errors: ["ADDRESS_NOT_FOUND"] }],
    ["post", "/users/me/addresses", "Save an address", { body: deliveryForms.addressCreate, status: 201, data: "Address", errors: ["ADDRESS_LIMIT"], description: "The first address becomes the default. Indian phone numbers are brought to one form. Nothing checks whose number it is." }],
    ["patch", "/users/me/addresses/:id", "Edit an address", { params: byId, body: deliveryForms.addressUpdate, data: "Address", errors: ["ADDRESS_NOT_FOUND", "ADDRESS_CHANGED"], description: "Send the whole address with its version. An optional field that is missing is emptied. An open checkout to this address ends when what is delivered to changed." }],
    ["put", "/users/me/addresses/:id/default", "Make an address the default", { params: byId, data: "Address", errors: ["ADDRESS_NOT_FOUND"] }],
    ["delete", "/users/me/addresses/:id", "Remove an address", { params: byId, data: "Removed", errors: ["ADDRESS_NOT_FOUND", "ADDRESS_IN_USE"], description: "The record is archived. When it was the default, the oldest address that is left becomes the default. An open checkout to this address ends." }],
    ["get", "/wishlist", "List saved meal kits", { query: commerceForms.wishlistQuery, data: ["WishlistItem"], paging: "pages", description: "A product that left the menu stays in the list with the name it was saved under, and nothing else." }],
    ["get", "/wishlist/ids", "List only the IDs of saved meal kits", { data: "WishedProducts" }],
    ["put", "/wishlist/items/:productId", "Save a meal kit", { params: commerceForms.productParams, data: "Saved", errors: ["KIT_NOT_FOUND", "WISHLIST_LIMIT"], description: "Saving it again changes nothing." }],
    ["delete", "/wishlist/items/:productId", "Remove a saved meal kit", { params: commerceForms.productParams, data: "Saved" }],
    ["post", "/wishlist/items/:productId/move", "Move a saved meal kit to the cart", { params: commerceForms.productParams, body: commerceForms.moveWishlist, data: "Cart", errors: ["WISH_NOT_FOUND", ...addErrors] }],
    ["post", "/products/:slug/reviews", "Review a delivered meal kit", { params: slugParams, body: adminForms.reviewBody, status: 201, data: "ReviewStatus", errors: ["PURCHASE_NOT_FOUND"] }],
  ]),
  ...group("Subscriptions", "signed-in", [
    ["post", "/subscriptions/quote", "Price and validate a subscription enrollment", {
      body: subscriptionForms.subscriptionQuote, data: "SubscriptionQuote",
      errors: ["FORBIDDEN", "SUBSCRIPTIONS_UNAVAILABLE", "BILLING_MODE_UNAVAILABLE", "PLAN_NOT_FOUND", "PLAN_NOT_SUBSCRIBABLE", "MENU_NOT_FOUND", "MENU_CLOSED", "ADDRESS_NOT_FOUND", "NOT_SERVICEABLE", "DELIVERY_PAUSED", "SLOT_UNAVAILABLE"],
      description: "Customer accounts only. Reads only and reserves nothing. Returns the revision and policy version that enrollment must echo.",
    }],
    ["post", "/subscriptions", "Enroll in a meal box subscription", {
      body: subscriptionForms.enroll, status: 201, data: "Subscription", idempotent: "required",
      errors: [...subscriptionErrors, "BILLING_MODE_UNAVAILABLE", "PLAN_NOT_FOUND", "PLAN_NOT_SUBSCRIBABLE", "MENU_NOT_FOUND", "MENU_CLOSED", "ADDRESS_NOT_FOUND", "NOT_SERVICEABLE", "DELIVERY_PAUSED", "SLOT_UNAVAILABLE", "INVALID_BOX", "QUOTE_CHANGED", "SUBSCRIPTION_LIMIT", ...keyErrors],
      description: "Explicit `accept: true`, current `revision`, and `policyVersion` are required. Manual renewal activates immediately without charging. Automatic renewal stays `AWAITING_AUTHORIZATION` until Razorpay confirms.",
    }],
    ["get", "/subscriptions", "List own subscriptions", { data: ["SubscriptionSummary"], errors: ["FORBIDDEN"] }],
    ["get", "/subscriptions/:id", "Read an own subscription with upcoming cycles and history", { params: byId, data: "Subscription", errors: ["FORBIDDEN", "SUBSCRIPTION_NOT_FOUND"] }],
    ["get", "/subscriptions/:id/cycles", "List cycles of an own subscription", { params: byId, query: subscriptionForms.pageQuery, data: ["SubscriptionCycle"], paging: "pages", errors: ["FORBIDDEN", "SUBSCRIPTION_NOT_FOUND"] }],
    ["patch", "/subscriptions/:id/preferences", "Update address, delivery window, defaults, or plan", {
      params: byId, body: subscriptionForms.preferences, data: "Subscription",
      errors: [...subscriptionErrors, "NOT_SERVICEABLE", "BOX_NOT_DELIVERABLE", "AGREEMENT_CHANGED", "INVALID_WINDOW", "MENU_CLOSED", "INVALID_BOX", "QUOTE_CHANGED", "BILLING_MODE_UNAVAILABLE", "PLAN_NOT_FOUND", "PLAN_NOT_SUBSCRIBABLE", "ADDRESS_NOT_FOUND", "DELIVERY_PAUSED", "SLOT_UNAVAILABLE"],
    }],
    ["patch", "/subscriptions/:id/cycles/:cycleId/selection", "Choose meals for an eligible upcoming cycle", {
      params: byCycle, body: subscriptionForms.selection, data: "Subscription",
      errors: [...subscriptionErrors, "CYCLE_NOT_FOUND", "CYCLE_NOT_EDITABLE", "INVALID_BOX"],
    }],
    ["post", "/subscriptions/:id/cycles/:cycleId/renew", "Prepare checkout for one manual renewal cycle", {
      params: byCycle, body: subscriptionForms.renew, data: "CheckoutSession", idempotent: "required",
      errors: [...subscriptionErrors, "CYCLE_NOT_FOUND", "AUTOMATIC_PAYMENT", "CYCLE_NOT_READY", "SLOT_UNAVAILABLE", "STOCK_UNAVAILABLE", "STOCK_UNKNOWN", "MINIMUM_ORDER", "BOX_NOT_DELIVERABLE", "CHECKOUT_NOT_CONFIGURED", ...keyErrors],
      description: "Prepares bounded holds for the cycle without touching the regular shopping cart. Repeating the same key returns the existing checkout.",
    }],
    ["post", "/subscriptions/:id/cycles/:cycleId/skip", "Skip an eligible manual renewal cycle", {
      params: byCycle, body: subscriptionForms.skip, data: "Subscription", idempotent: "required",
      errors: [...subscriptionErrors, "CYCLE_NOT_FOUND", "CYCLE_NOT_EDITABLE", ...keyErrors],
    }],
    ["post", "/subscriptions/:id/pause", "Pause a subscription", {
      params: byId, body: subscriptionForms.actWithReason, data: "Subscription", idempotent: "required",
      errors: [...subscriptionErrors, ...keyErrors],
    }],
    ["post", "/subscriptions/:id/resume", "Resume a paused subscription", {
      params: byId, body: subscriptionForms.act, data: "Subscription", idempotent: "required",
      errors: [...subscriptionErrors, ...keyErrors],
    }],
    ["post", "/subscriptions/:id/cancel", "Cancel future subscription renewals", {
      params: byId, body: subscriptionForms.actWithReason, data: "Subscription", idempotent: "required",
      errors: [...subscriptionErrors, ...keyErrors],
      description: "Preserves already confirmed orders and does not automatically refund historical payments.",
    }],
    ["post", "/subscriptions/:id/verify", "Verify Razorpay subscription authorization", {
      params: byId, body: subscriptionForms.verify, data: "Subscription",
      errors: [...subscriptionErrors, "PAYMENT_SIGNATURE_INVALID", "PAYMENT_METHOD_UNAVAILABLE"],
      description: "Checks the `payment_id|subscription_id` HMAC signature, then reads authoritative state from Razorpay.",
    }],
  ]),
  ...group("Checkout and orders", "signed-in", [
    ["post", "/checkout/quote", "Price the cart for an address and a delivery window", {
      body: deliveryForms.checkoutQuote, data: "CheckoutQuote", errors: checkoutErrors,
      description: "Reads only: it holds nothing and creates nothing. Customer accounts only. The coupon is the one in the cart. Amounts in the request are refused as unknown fields.",
    }],
    ["post", "/checkout/sessions", "Prepare a checkout and hold everything it needs", {
      body: deliveryForms.checkoutSession, status: 201, data: "CheckoutSession", idempotent: "required", errors: [...checkoutErrors, ...keyErrors, "QUOTE_CHANGED", "PAYMENT_METHOD_UNAVAILABLE", "PAYMENT_IN_PROGRESS", "TOO_BUSY", "TRANSACTIONS_UNAVAILABLE"],
      description: "Works the quote out again and compares it with the fingerprint that the customer accepted. When they differ, it answers QUOTE_CHANGED with the present quote in `error.current` and holds nothing. Otherwise it holds the ingredients, one place in the delivery window, and one use of the coupon in a single transaction. The same key and body answer 200 with the first result. A customer has at most one open checkout: preparing the same one again returns it without more time, and preparing another one ends it.",
    }],
    ["get", "/checkout/sessions/current", "Read the open checkout, if there is one", { data: "CurrentCheckout", errors: ["FORBIDDEN"] }],
    ["get", "/checkout/sessions/:id", "Read an own checkout", { params: byId, data: "CheckoutSession", errors: ["FORBIDDEN", "CHECKOUT_NOT_FOUND"], description: "Compares it with the shop first. One that ran out, or that no longer matches the cart, the address, the prices, the delivery window, or the stock, ends here and gives everything back. Reading never extends it." }],
    ["post", "/checkout/sessions/:id/cancel", "Cancel an own checkout", { params: byId, data: "CheckoutSession", errors: ["FORBIDDEN", "CHECKOUT_NOT_FOUND", "CHECKOUT_ENDED"], description: "Gives everything back and keeps the cart. Repeating it changes nothing." }],
    ["post", "/checkout/sessions/:id/payment-attempts", "Start, or take up again, the online payment of a checkout", {
      params: byId, body: paymentForms.startPayment, data: "PaymentLaunch", idempotent: "required",
      errors: ["FORBIDDEN", "CHECKOUT_NOT_FOUND", "CHECKOUT_EXPIRED", "QUOTE_CHANGED", "PAYMENT_ALREADY_COMPLETED", "PAYMENT_IN_PROGRESS", "PAYMENT_RECONCILIATION_REQUIRED", ...gatewayErrors, ...keyErrors, "TOO_BUSY", "TRANSACTIONS_UNAVAILABLE"],
      description: "Customer accounts only. The amount comes from the checkout and is never sent. It creates the order as `pending_payment`, creates the order at the gateway, and returns what Razorpay Checkout needs. The holds stay with the checkout and the cart is not touched. Calling it again returns the same order, after asking the gateway whether it was already paid.",
    }],
    ["post", "/payments/razorpay/verify", "Confirm a payment that Razorpay Checkout reported", {
      body: paymentForms.verifyPayment, data: "PaymentStatus",
      errors: ["FORBIDDEN", "NOT_FOUND", "PAYMENT_SIGNATURE_INVALID", "PAYMENT_AMOUNT_MISMATCH", "PAYMENT_CURRENCY_MISMATCH", "PAYMENT_METHOD_UNAVAILABLE", "TRANSACTIONS_UNAVAILABLE"],
      description: "Checks the signature against the stored gateway order ID, then reads the payment from the gateway. The order is confirmed only for a captured payment of the exact amount. An authorised payment stays pending. Repeating it changes nothing.",
    }],
    ["post", "/orders", "Place an order from a prepared checkout", {
      body: orderForms.placeOrder, status: 201, data: "OrderConfirmation", idempotent: "required",
      errors: ["FORBIDDEN", "CHECKOUT_NOT_FOUND", "CHECKOUT_ENDED", "QUOTE_CHANGED", "PAYMENT_METHOD_UNAVAILABLE", "PAYMENT_IN_PROGRESS", "PAYMENT_ALREADY_COMPLETED", "BATCH_BLOCKED", ...keyErrors, "TOO_BUSY", "TRANSACTIONS_UNAVAILABLE"],
      description: "Customer accounts only. Products and amounts come from the checkout, never from the request. The order, its first event, the committed ingredients, slot place and coupon use, the used checkout and the emptied cart are saved in one transaction. A cash-on-delivery order is `confirmed` with payment `pending_collection`. One checkout gives at most one order: a repeated request returns it with status 200.",
    }],
    ["get", "/orders", "List own orders", { query: orderForms.customerOrdersQuery, data: ["Order"], paging: "page", description: "`view` is all, active, delivered, or cancelled." }],
    ["get", "/orders/:number", "Read an own order", { params: orderParams, data: "OrderDetail", errors: ["NOT_FOUND"] }],
    ["get", "/orders/:number/timeline", "Read the recorded status changes", { params: orderParams, data: "Tracking", errors: ["NOT_FOUND"] }],
    ["get", "/orders/:number/tracking", "Read authenticated live tracking snapshot for an own order", { params: orderParams, data: "OrderLiveTracking", errors: ["NOT_FOUND"] }],
    ["post", "/orders/:number/delivery-code", "Generate or rotate a 6-digit delivery verification code", { params: orderParams, body: deliveryOpsForms.noBody, status: 201, data: "DeliveryCodeIssued", errors: ["NOT_FOUND", "CONFLICT", "FEATURE_UNAVAILABLE"] }],
    ["get", "/orders/:number/receipt", "Download the order details as text", { params: orderParams, text: true, errors: ["NOT_FOUND"] }],
    ["get", "/orders/:number/payment", "Read the payment of an own order", { params: orderParams, data: "PaymentStatus", errors: ["NOT_FOUND"], description: "What was verified or received, what is outstanding, and what was or is being refunded." }],
    ["get", "/orders/:number/invoice", "Download the receipt or summary of an own order as PDF", { params: orderParams, pdf: true, errors: ["NOT_FOUND", "DOCUMENT_NOT_AVAILABLE"], description: "A payment receipt after the money is received, and an order summary for unpaid cash on delivery. Neither is a tax invoice." }],
    ["post", "/orders/:number/cancel", "Cancel an own order", { params: orderParams, body: orderForms.cancelOrder, data: "OrderDetail", errors: ["NOT_FOUND", "ORDER_CHANGED", "CANCELLATION_UNAVAILABLE", "BOOKING_INCONSISTENT", "RESERVATION_CLOSED", "TRANSACTIONS_UNAVAILABLE"], description: "Possible while the order is confirmed, or stopped by a fulfillment exception before packing, and before the cancellation deadline. Repeating it changes nothing." }],
    ["post", "/orders/:number/reorder", "Add the available items to the cart again", { params: orderParams, body: commerceForms.noFields, data: "Reorder", idempotent: "required", errors: ["NOT_FOUND", ...keyErrors], description: "At today's prices. A changed price or recipe waits for review in the cart. Nothing is ordered." }],
  ]),
  ...group("Engagement and Support", "signed-in", [
    ["get", "/products/:slug/reviews/summary", "Read product rating distribution and verified reviews", { access: "public", params: slugParams, query: engagementForms.publicReviewsQuery, data: "PublicReviewSummary", errors: ["PRODUCT_NOT_FOUND"] }],
    ["get", "/help/articles", "Search and browse published help center articles", { access: "public", query: engagementForms.publicHelpQuery, data: ["HelpArticleView"] }],
    ["get", "/help/articles/:slug", "Read a published help article", { access: "public", params: engagementForms.bySlug, data: "HelpArticleView", errors: ["NOT_FOUND"] }],
    ["get", "/users/me/review-eligibility", "List delivered items eligible for verified review", { data: "ReviewEligibility" }],
    ["get", "/users/me/reviews", "List own submitted reviews", { data: ["CustomerReviewItem"] }],
    ["post", "/users/me/reviews", "Submit a verified-purchase review", { body: engagementForms.reviewCreateBody, status: 201, data: "ReviewCreated", errors: ["PRODUCT_NOT_FOUND", "PURCHASE_NOT_FOUND", "DUPLICATE_REVIEW", "FEATURE_UNAVAILABLE"] }],
    ["patch", "/users/me/reviews/:id", "Edit an own review (returns to moderation)", { params: byId, body: engagementForms.reviewEditBody, data: "ReviewCreated", errors: ["NOT_FOUND", "CONFLICT"] }],
    ["delete", "/users/me/reviews/:id", "Withdraw an own review", { params: byId, body: engagementForms.noBody, data: "ReviewCreated", errors: ["NOT_FOUND"] }],
    ["post", "/reviews/:id/report", "Report an inappropriate published review", { params: byId, body: engagementForms.reviewReportBody, data: "ReviewReported", errors: ["NOT_FOUND"] }],
    ["post", "/reviews/:id/helpful", "Toggle helpful vote on a published review", { params: byId, body: engagementForms.noBody, data: "ReviewHelpful", errors: ["NOT_FOUND"] }],
    ["get", "/users/me/notifications", "List own in-app notifications", { query: engagementForms.notificationsQuery, data: ["NotificationItem"], paging: "pages" }],
    ["get", "/users/me/notifications/unread-count", "Read own unread notification count", { data: "UnreadCount" }],
    ["post", "/users/me/notifications/:id/read", "Mark one notification as read", { params: byId, body: engagementForms.noBody, data: "NotificationRead", errors: ["NOT_FOUND"] }],
    ["post", "/users/me/notifications/read-all", "Mark notifications up to server cutoff as read", { body: engagementForms.markAllReadBody, data: "NotificationsMarkedAll" }],
    ["post", "/users/me/push-subscriptions", "Register an optional HTTPS Web Push subscription", { body: engagementForms.pushSubscribeBody, status: 201, data: "PushSubscribed", errors: ["FEATURE_UNAVAILABLE", "UNSAFE_PUSH_ENDPOINT"] }],
    ["delete", "/users/me/push-subscriptions", "Revoke a Web Push subscription", { body: engagementForms.pushUnsubscribeBody, data: "PushRemoved" }],
    ["get", "/support/tickets", "List own support tickets", { query: engagementForms.customerTicketsQuery, data: ["SupportTicketSummary"], paging: "pages" }],
    ["post", "/support/tickets", "Create a support ticket linked to optional owned order/subscription", { body: engagementForms.ticketCreateBody, status: 201, data: "SupportTicketSummary", errors: ["NOT_FOUND"] }],
    ["get", "/support/tickets/:id", "Read own support ticket (public messages only)", { params: byId, data: "SupportTicketSummary", errors: ["NOT_FOUND"] }],
    ["get", "/support/tickets/:id/messages", "List public messages for an own support ticket", { params: byId, query: engagementForms.ticketMessagesQuery, data: ["SupportMessageItem"], paging: "pages", errors: ["NOT_FOUND"] }],
    ["post", "/support/tickets/:id/messages", "Reply to an own support ticket", { params: byId, body: engagementForms.ticketMessageBody, status: 201, data: "SupportMessageItem", errors: ["NOT_FOUND", "INVALID_TICKET_TRANSITION"] }],
    ["post", "/support/tickets/:id/reopen", "Reopen an eligible resolved or closed ticket", { params: byId, body: engagementForms.ticketReopenBody, data: "SupportTicketSummary", errors: ["NOT_FOUND", "INVALID_TICKET_TRANSITION"] }],
    ["post", "/support/tickets/:id/attachments", "Upload a private evidence image for an own ticket", { params: byId, query: engagementForms.attachmentQuery, image: true, status: 201, data: "SupportAttachmentMeta", errors: ["NOT_FOUND", "FEATURE_UNAVAILABLE", "INVALID_IMAGE", "UNSUPPORTED_IMAGE", "PAYLOAD_TOO_LARGE"] }],
    ["get", "/support/tickets/:id/attachments/:attachmentId", "Download a private attachment for an own ticket", { params: engagementForms.byAttachment, text: true, errors: ["NOT_FOUND"] }],
  ]),
  ...group("Administration — Engagement & Support", "admin", [
    ["get", "/admin/reviews/queue", "List reviews for moderation with rating and report filters", { query: engagementForms.adminReviewsQuery, data: ["AdminReview"], paging: "cursor" }],
    ["post", "/admin/reviews/:id/moderate", "Approve, reject, or hide a review with optional reason", { params: byId, body: engagementForms.adminReviewModerateBody, data: "ReviewStatus", errors: ["NOT_FOUND"] }],
    ["post", "/admin/reviews/:id/reply", "Post an official FOODBOX reply on a review", { params: byId, body: engagementForms.adminReviewReplyBody, data: "ReviewReplied", errors: ["NOT_FOUND"] }],
    ["get", "/admin/support/tickets", "List support tickets for staff", { query: engagementForms.adminTicketsQuery, data: ["SupportTicketSummary"], paging: "pages" }],
    ["get", "/admin/support/tickets/:id", "Read support ticket including internal staff notes", { params: byId, data: "SupportTicketSummary", errors: ["NOT_FOUND"] }],
    ["post", "/admin/support/tickets/:id/assign", "Assign ticket owner or adjust priority", { params: byId, body: engagementForms.adminTicketAssignBody, data: "SupportTicketSummary", errors: ["NOT_FOUND", "CONFLICT"] }],
    ["post", "/admin/support/tickets/:id/reply", "Post a public support reply and notify customer", { params: byId, body: engagementForms.ticketMessageBody, status: 201, data: "SupportMessageItem", errors: ["NOT_FOUND"] }],
    ["post", "/admin/support/tickets/:id/note", "Add a private internal staff note (never sent to customer)", { params: byId, body: engagementForms.ticketMessageBody, status: 201, data: "SupportMessageItem", errors: ["NOT_FOUND"] }],
    ["post", "/admin/support/tickets/:id/transition", "Transition a support ticket along the state machine", { params: byId, body: engagementForms.adminTicketTransitionBody, data: "SupportTicketSummary", errors: ["NOT_FOUND", "CONFLICT", "INVALID_TICKET_TRANSITION"] }],
    ["get", "/admin/support/tickets/:id/attachments/:attachmentId", "Download a private support ticket attachment as staff", { params: engagementForms.byAttachment, text: true, errors: ["NOT_FOUND"] }],
    ["get", "/admin/help/articles", "List help center articles of every status", { query: engagementForms.adminHelpQuery, data: ["HelpArticleView"], paging: "pages" }],
    ["post", "/admin/help/articles", "Create a draft help center article", { body: engagementForms.helpArticleCreateBody, status: 201, data: "HelpArticleView", errors: ["CONFLICT"] }],
    ["patch", "/admin/help/articles/:id", "Edit a help center article draft or archive it", { params: byId, body: engagementForms.helpArticleUpdateBody, data: "HelpArticleView", errors: ["NOT_FOUND", "CONFLICT"] }],
    ["post", "/admin/help/articles/:id/publish", "Publish a validated help center article", { params: byId, body: engagementForms.helpArticlePublishBody, data: "HelpArticleView", errors: ["NOT_FOUND", "CONFLICT", "PUBLICATION_BLOCKED"] }],
    ["get", "/admin/notifications/deliveries", "List notification delivery attempts", { query: engagementForms.deliveriesQuery, data: ["DeliveryAttemptRow"], paging: "pages" }],
    ["post", "/admin/notifications/deliveries/:id/retry", "Queue a failed, unknown, or expired notification delivery for retry", { params: byId, body: engagementForms.noBody, data: "DeliveryRetryAck", errors: ["NOT_FOUND", "CONFLICT"] }],
    ["get", "/admin/analytics/engagement", "Read review, notification, and support KPIs", { data: "EngagementAnalytics" }],
  ]),
  ...group("Administration", "admin", [
    ["get", "/admin", "Read the totals", { data: "AdminOverview" }],
    ["get", "/admin/overview", "Read the totals", { data: "AdminOverview" }],
    ["get", "/admin/me", "Read own effective staff permission profile", { data: "AdminMe" }],
    ["get", "/admin/dashboard", "Read executive dashboard KPIs with comparison period", { query: adminOpsForms.analyticsQuery, data: "AdminDashboard" }],
    ["get", "/admin/analytics/orders", "Read order trends and breakdowns", { query: adminOpsForms.analyticsQuery, data: "AdminAnalyticsPayload" }],
    ["get", "/admin/analytics/collections", "Read verified collections, refunds, and COD custody", { query: adminOpsForms.analyticsQuery, data: "AdminAnalyticsPayload" }],
    ["get", "/admin/analytics/products", "Read product, add-on, category, and box performance", { query: adminOpsForms.analyticsQuery, data: "AdminAnalyticsPayload" }],
    ["get", "/admin/analytics/customers", "Read customer cohort and repeat purchase metrics", { query: adminOpsForms.analyticsQuery, data: "AdminAnalyticsPayload" }],
    ["get", "/admin/analytics/subscriptions", "Read subscription summary analytics", { data: "SubscriptionFigures" }],
    ["get", "/admin/analytics/inventory", "Read inventory summary and demand forecast", { query: adminOpsForms.analyticsQuery, data: "AdminAnalyticsPayload" }],
    ["get", "/admin/analytics/delivery", "Read delivery completion, timing, and workload metrics", { query: adminOpsForms.analyticsQuery, data: "AdminAnalyticsPayload" }],
    ["get", "/admin/exceptions", "Read unified live operational exception queue", { query: adminOpsForms.exceptionsQuery, data: "AdminExceptions" }],
    ["get", "/admin/customers", "List and search customer accounts", { query: adminOpsForms.customersQuery, data: ["AdminCustomer"], paging: "pages" }],
    ["get", "/admin/customers/:id", "Read safe customer operational record", { params: byId, data: "AdminCustomerDetail", errors: ["NOT_FOUND"] }],
    ["post", "/admin/customers/:id/restrict", "Suspend a customer account and revoke active sessions", { params: byId, body: adminOpsForms.customerActionBody, data: "AdminCustomerDetail", errors: ["NOT_FOUND", "CONFLICT"] }],
    ["post", "/admin/customers/:id/restore", "Restore a restricted customer account", { params: byId, body: adminOpsForms.customerActionBody, data: "AdminCustomerDetail", errors: ["NOT_FOUND", "CONFLICT"] }],
    ["get", "/admin/staff", "List administrator accounts and effective permissions", { data: ["AdminStaffMember"] }],
    ["post", "/admin/staff", "Provision an administrator account with a permission profile", { body: adminOpsForms.staffCreateBody, status: 201, data: "AdminStaffMember", errors: ["FORBIDDEN", "CONFLICT", "VALIDATION_ERROR"] }],
    ["patch", "/admin/staff/:id/permissions", "Update staff profile or permissions and revoke active sessions", { params: byId, body: adminOpsForms.staffPermissionsBody, data: "AdminStaffMember", errors: ["FORBIDDEN", "REAUTH_REQUIRED", "NOT_FOUND", "CONFLICT"] }],
    ["post", "/admin/staff/:id/deactivate", "Deactivate a staff account and revoke active sessions", { params: byId, body: adminOpsForms.staffDeactivateBody, data: "StaffDeactivated", errors: ["FORBIDDEN", "REAUTH_REQUIRED", "NOT_FOUND", "CONFLICT"] }],
    ["get", "/admin/reports", "List accessible private business reports", { query: adminOpsForms.reportsQuery, data: ["AdminReportRecord"], paging: "pages" }],
    ["post", "/admin/reports", "Generate a private CSV business report", { body: adminOpsForms.reportCreateBody, status: 201, data: "AdminReportRecord", errors: ["FORBIDDEN", "FEATURE_UNAVAILABLE", "VALIDATION_ERROR"] }],
    ["get", "/admin/reports/:id", "Read metadata for a private business report", { params: byId, data: "AdminReportRecord", errors: ["FORBIDDEN", "NOT_FOUND"] }],
    ["get", "/admin/reports/:id/download", "Download a private CSV business report", { params: byId, text: true, errors: ["FORBIDDEN", "NOT_FOUND", "DOCUMENT_NOT_AVAILABLE"] }],
    ["get", "/admin/audit", "Search read-only administrative audit events", { query: adminOpsForms.auditQuery, data: ["AdminAuditEvent"], paging: "pages" }],
    ["get", "/admin/settings", "Read versioned business settings and capability flags", { data: "BusinessSettingsView" }],
    ["patch", "/admin/settings", "Update allowlisted business settings with version check", { body: adminOpsForms.settingsUpdateBody, data: "BusinessSettingsView", errors: ["CONFLICT", "VALIDATION_ERROR"] }],
    ["get", "/admin/operations/health", "Read operational health and capability flags", { data: "OperationsHealth" }],
    ["get", "/admin/products", "List and search products of every status", { query: adminForms.productAdminQuery, data: ["AdminProductRow"], paging: "pages" }],
    ["post", "/admin/products", "Create a draft product", { body: adminForms.productForms.create, status: 201, data: "AdminProduct", errors: ["CONFLICT"] }],
    ["get", "/admin/products/:id", "Read a product with its publication checklist", { params: byId, data: "AdminProduct", errors: ["NOT_FOUND"] }],
    ["get", "/admin/products/:id/preview", "Read a product as customers would see it", { params: byId, data: "ProductPreview", errors: ["NOT_FOUND"] }],
    ["patch", "/admin/products/:id", "Change a product", { params: byId, body: adminForms.productForms.update, data: "AdminProduct", errors: ["NOT_FOUND", ...productErrors], description: "Send the version and only the fields that change. The status is refused as an unknown field." }],
    ["post", "/admin/products/:id/publish", "Publish a complete product", { params: byId, body: adminForms.versionBody, data: "AdminProduct", errors: ["NOT_FOUND", "CATALOGUE_CHANGED", "PRODUCT_ARCHIVED", "PUBLICATION_BLOCKED"] }],
    ["post", "/admin/products/:id/unpublish", "Return a product to draft", { params: byId, body: adminForms.versionBody, data: "AdminProduct", errors: ["NOT_FOUND", "CATALOGUE_CHANGED"], description: "Also restores an archived product as a draft." }],
    ["delete", "/admin/products/:id", "Archive a product", { params: byId, body: adminForms.versionBody, data: "AdminProduct", errors: ["NOT_FOUND", "CATALOGUE_CHANGED"], description: "Orders keep their own copy of what was bought." }],
    ["post", "/admin/categories/reorder", "Set the order of the categories", { body: adminForms.reorderBody, data: ["AdminCategory"], errors: ["NOT_FOUND", "CATALOGUE_CHANGED"] }],
    ...managed("/admin/categories", "a category", "AdminCategory", adminForms.categoryForms),
    ...managed("/admin/ingredients", "an ingredient", "AdminIngredient", adminForms.ingredientForms),
    ...managed("/admin/recipes", "a recipe", "AdminRecipe", adminForms.recipeForms),
    ...managed("/admin/add-ons", "an add-on", "AdminAddOn", adminForms.addOnForms),
    ...managed("/admin/suppliers", "a supplier", "AdminSupplier", adminForms.supplierForms),
    ["get", "/admin/media/settings", "See whether image uploads are set up", { data: "MediaSettings" }],
    ["post", "/admin/media", "Upload an image", {
      query: adminForms.mediaQuery, image: true, status: 201, data: "Media", errors: ["INVALID_IMAGE", "UNSUPPORTED_IMAGE", "IMAGE_UPLOAD_FAILED", "IMAGE_SERVICE_UNAVAILABLE"],
      description: "Send the picture as the request body and its file name in `name`. It is checked by content, resized to at most 1800 pixels, and stored as WebP without its original metadata.",
    }],
    ["delete", "/admin/media/:id", "Delete an unused image", { params: byId, data: "Removed", errors: ["NOT_FOUND", "MEDIA_IN_USE", "IMAGE_REMOVAL_FAILED", "IMAGE_SERVICE_UNAVAILABLE"] }],
    ["get", "/admin/reviews", "List reviews by status", { query: adminForms.reviewListQuery, data: ["AdminReview"], paging: "cursor" }],
    ["patch", "/admin/reviews/:id", "Publish or reject a review", { params: byId, body: adminForms.reviewStatusBody, data: "ReviewStatus", errors: ["NOT_FOUND"] }],
    ["get", "/admin/delivery-zones", "List and search delivery areas", { query: deliveryForms.zoneQuery, data: ["AdminDeliveryZone"], paging: "pages", description: "`q` finds a part of the name or city, or a whole PIN code. Without `state`, archived areas are left out." }],
    ["post", "/admin/delivery-zones", "Create a delivery area", { body: deliveryForms.zoneCreate, status: 201, data: "AdminDeliveryZone", errors: ["PIN_OVERLAP"], description: "It is inactive unless `state` says otherwise. A PIN code can belong to one active area only." }],
    ["get", "/admin/delivery-zones/:id", "Read a delivery area", { params: byId, data: "AdminDeliveryZone", errors: ["NOT_FOUND"] }],
    ["patch", "/admin/delivery-zones/:id", "Change, activate, pause, or deactivate a delivery area", { params: byId, body: deliveryForms.zoneUpdate, data: "AdminDeliveryZone", errors: [...deliveryErrors, "PIN_OVERLAP"], description: "Send the version and only the fields that change. Closing or pausing an area, or removing a PIN code, answers CHECKOUTS_ACTIVE while customers check out there, unless `endCheckouts` is true." }],
    ["delete", "/admin/delivery-zones/:id", "Archive a delivery area", { params: byId, body: deliveryForms.versionedArchive, data: "AdminDeliveryZone", errors: deliveryErrors, description: "Nothing is deleted." }],
    ["get", "/admin/delivery-slots", "List delivery windows", { query: deliveryForms.slotListQuery, data: ["AdminDeliverySlot"], paging: "pages" }],
    ["post", "/admin/delivery-slots", "Create a delivery window", { body: deliveryForms.slotCreate, status: 201, data: "AdminDeliverySlot", errors: ["CONFLICT"], description: "Dates and times are in India time." }],
    ["post", "/admin/delivery-slots/generate", "Create the same windows on several dates", { body: deliveryForms.slotGenerate, data: "GeneratedSlots", description: "Running it twice adds nothing: a window that exists, even an archived one, stays as it is." }],
    ["get", "/admin/delivery-slots/:id", "Read a delivery window", { params: byId, data: "AdminDeliverySlot", errors: ["NOT_FOUND", "SLOT_NOT_FOUND"] }],
    ["patch", "/admin/delivery-slots/:id", "Change or switch a delivery window", { params: byId, body: deliveryForms.slotUpdate, data: "AdminDeliverySlot", errors: [...deliveryErrors, "SLOT_NOT_FOUND", "SLOT_BOOKED", "CONFLICT"], description: "The capacity cannot go below the places that are held or taken, and the times stay once one is. Switching it off answers CHECKOUTS_ACTIVE while customers hold a place, unless `endCheckouts` is true." }],
    ["delete", "/admin/delivery-slots/:id", "Archive a delivery window", { params: byId, body: deliveryForms.versionedArchive, data: "AdminDeliverySlot", errors: [...deliveryErrors, "SLOT_NOT_FOUND", "SLOT_BOOKED"], description: "Nothing is deleted. A future window with orders is refused." }],
    ["get", "/admin/coupons", "List and search coupons", { query: commerceForms.couponQuery, data: ["AdminCoupon"], paging: "pages", description: "Without `phase`, archived coupons are left out." }],
    ["post", "/admin/coupons", "Create a coupon", { body: commerceForms.couponCreate, status: 201, data: "AdminCoupon", errors: ["CONFLICT"], description: "It is inactive unless `state` says otherwise." }],
    ["post", "/admin/coupons/preview", "Calculate a rule for an amount", { body: commerceForms.couponPreview, data: "CouponRulePreview", description: "Saves nothing. Uses the same calculation as the cart." }],
    ["get", "/admin/coupons/:id", "Read a coupon with its recorded uses", { params: byId, data: "AdminCoupon", errors: ["NOT_FOUND"] }],
    ["patch", "/admin/coupons/:id", "Change, activate, or deactivate a coupon", { params: byId, body: commerceForms.couponUpdate, data: "AdminCoupon", errors: ["NOT_FOUND", "CATALOGUE_CHANGED"], description: "Send the version and only the fields that change. The code cannot change. Placed orders keep their discount." }],
    ["delete", "/admin/coupons/:id", "Archive a coupon", { params: byId, body: cartVersion, data: "AdminCoupon", errors: ["NOT_FOUND", "CATALOGUE_CHANGED"], description: "Nothing is deleted." }],
    ["get", "/admin/orders", "List and search orders", { query: orderForms.adminOrdersQuery, data: ["AdminOrder"], paging: "page" }],
    ["get", "/admin/orders/:number", "Read any order", { params: orderParams, data: "AdminOrderDetail", errors: ["NOT_FOUND"] }],
    ["post", "/admin/orders/:number/transition", "Record the next fulfillment step", { params: orderParams, body: orderForms.transitionOrder, data: "AdminOrderDetail", idempotent: "required", errors: [...orderErrors, "PAYMENT_REQUIRED", "INVENTORY_NOT_ISSUED", "BATCH_BLOCKED", "RESERVATION_CLOSED"], description: "Only the changes of the state machine. `packed` needs issued ingredients and `packingConfirmed`. Cancelling and resolving an exception have their own routes." }],
    ["post", "/admin/orders/:number/issue-inventory", "Take the ingredients of an order out of the stock", { params: orderParams, body: orderForms.issueInventory, data: "AdminOrderDetail", idempotent: "required", errors: [...orderErrors, "INVENTORY_ALREADY_ISSUED", "BATCH_BLOCKED", "RESERVATION_CLOSED", "STOCK_INCONSISTENT"], description: "For an order that is being prepared. Stock on hand and reserved go down once, with a movement for every batch." }],
    ["post", "/admin/orders/:number/cancel", "Cancel an order for the customer", { params: orderParams, body: orderForms.adminCancelOrder, data: "AdminOrderDetail", idempotent: "required", errors: [...orderErrors, "CANCELLATION_UNAVAILABLE", "BOOKING_INCONSISTENT", "RESERVATION_CLOSED"], description: "The reason is shown to the customer. Issued ingredients do not return to the stock." }],
    ["post", "/admin/orders/:number/resolve-exception", "Let a stopped order continue", { params: orderParams, body: orderForms.resolveException, data: "AdminOrderDetail", idempotent: "required", errors: [...orderErrors, "BATCH_BLOCKED", "RESERVATION_CLOSED", "RESERVATION_NOT_BLOCKED", "STOCK_UNAVAILABLE"], description: "`reallocate` takes other batches of the same ingredients. `resume` works when the batches are usable again. To give up, cancel the order." }],
    ["post", "/admin/orders/:number/cod-collection", "Record cash collected for a delivered order", {
      params: orderParams, body: paymentForms.codCollection, data: "AdminOrderDetail", idempotent: "required",
      errors: ["NOT_FOUND", "CASH_COLLECTION_UNAVAILABLE", "PAYMENT_ALREADY_COMPLETED", "PAYMENT_AMOUNT_MISMATCH", ...keyErrors, "TRANSACTIONS_UNAVAILABLE"],
      description: "The whole order total, once. It is recorded with the person who entered it and cannot be changed. Delivering an order never marks it as paid.",
    }],
    ["get", "/admin/orders/:number/invoice", "Download the receipt or summary of any order as PDF", { params: orderParams, pdf: true, errors: ["NOT_FOUND", "DOCUMENT_NOT_AVAILABLE"] }],
  ]),
  ...group("Delivery Agent Portal", "signed-in", [
    ["get", "/delivery-agent/me", "Read own delivery agent profile and workload", { data: "AgentSelfProfile" }],
    ["patch", "/delivery-agent/me", "Update own availability, display name, or contact phone", { body: deliveryOpsForms.agentSelfUpdate, data: "AgentSelfProfile", errors: ["NOT_FOUND", "CONFLICT"] }],
    ["get", "/delivery-agent/assignments", "List own delivery assignments", { query: deliveryOpsForms.assignmentsQuery, data: ["DeliveryAssignment"], paging: "pages" }],
    ["get", "/delivery-agent/assignments/:id", "Read an own assignment with tracking and payment state", { params: byId, data: "DeliveryAssignment", errors: ["NOT_FOUND"] }],
    ["post", "/delivery-agent/assignments/:id/accept", "Accept an offered delivery assignment", { params: byId, body: deliveryOpsForms.versioned, data: "DeliveryAssignment", errors: ["NOT_FOUND", "CONFLICT", "INVALID_ASSIGNMENT_TRANSITION", "OFFER_EXPIRED", "AGENT_AT_CAPACITY"] }],
    ["post", "/delivery-agent/assignments/:id/decline", "Decline an offered delivery assignment", { params: byId, body: deliveryOpsForms.declineBody, data: "DeliveryAssignment", errors: ["NOT_FOUND", "CONFLICT", "INVALID_ASSIGNMENT_TRANSITION"] }],
    ["post", "/delivery-agent/assignments/:id/pickup", "Confirm package pickup and move order out for delivery", { params: byId, body: deliveryOpsForms.pickupBody, data: "DeliveryAssignment", errors: ["NOT_FOUND", "CONFLICT", "INVALID_ASSIGNMENT_TRANSITION", "INVENTORY_NOT_ISSUED", "PAYMENT_REQUIRED"] }],
    ["post", "/delivery-agent/assignments/:id/tracking/start", "Start a permission-based tracking session", { params: byId, body: deliveryOpsForms.noBody, data: "TrackingSessionInfo", errors: ["NOT_FOUND", "FEATURE_UNAVAILABLE", "TRACKING_UNAVAILABLE"] }],
    ["post", "/delivery-agent/assignments/:id/tracking/location", "Submit a validated GPS location sample", { params: byId, body: deliveryOpsForms.locationSample, data: "LocationAck", errors: ["NOT_FOUND", "FEATURE_UNAVAILABLE", "TRACKING_UNAVAILABLE", "STALE_LOCATION", "RATE_LIMITED"] }],
    ["post", "/delivery-agent/assignments/:id/tracking/stop", "Stop active location sharing", { params: byId, body: deliveryOpsForms.noBody, data: "TrackingStop", errors: ["NOT_FOUND"] }],
    ["post", "/delivery-agent/assignments/:id/complete", "Verify handoff and complete delivery", { params: byId, body: deliveryOpsForms.completeBody, data: "DeliveryAssignment", errors: ["NOT_FOUND", "CONFLICT", "INVALID_ASSIGNMENT_TRANSITION", "DELIVERY_CODE_REQUIRED", "DELIVERY_CODE_INVALID", "DELIVERY_CODE_LOCKED"] }],
    ["post", "/delivery-agent/assignments/:id/fail", "Report a failed delivery attempt", { params: byId, body: deliveryOpsForms.failBody, data: "DeliveryAssignment", errors: ["NOT_FOUND", "CONFLICT", "INVALID_ASSIGNMENT_TRANSITION"] }],
    ["post", "/delivery-agent/assignments/:id/cod-collection", "Record exact COD collected for an assigned order", { params: byId, body: deliveryOpsForms.codCollectBody, data: "AgentCodReceipt", errors: ["NOT_FOUND", "FEATURE_UNAVAILABLE", "CASH_COLLECTION_UNAVAILABLE", "PAYMENT_ALREADY_COMPLETED", "PAYMENT_AMOUNT_MISMATCH"] }],
    ["get", "/delivery-agent/cash-ledger", "Read own COD custody and handover ledger", { data: "AgentCashLedger" }],
  ]),
  ...group("Dispatch and Cash Custody", "admin", [
    ["get", "/admin/delivery-agents", "List delivery agent profiles with current workload", { data: ["DeliveryAgent"] }],
    ["post", "/admin/delivery-agents", "Provision a delivery agent profile for a DELIVERY_AGENT account", { body: deliveryOpsForms.adminAgentCreate, status: 201, data: "DeliveryAgent", errors: ["NOT_FOUND", "CONFLICT", "VALIDATION_ERROR"] }],
    ["patch", "/admin/delivery-agents/:id", "Update delivery agent status, zones, or capacity", { params: byId, body: deliveryOpsForms.adminAgentUpdate, data: "DeliveryAgent", errors: ["NOT_FOUND", "CONFLICT", "VALIDATION_ERROR"] }],
    ["get", "/admin/dispatch", "Read dispatch queue, eligible agents, and operational metrics", { query: deliveryOpsForms.dispatchQuery, data: "DispatchBoard" }],
    ["post", "/admin/orders/:number/assign-delivery", "Assign a packed order to an eligible delivery agent", { params: orderParams, body: deliveryOpsForms.assignBody, status: 201, data: "DeliveryAssignment", errors: ["NOT_FOUND", "CONFLICT", "INVALID_ORDER_TRANSITION", "INVENTORY_NOT_ISSUED", "PAYMENT_REQUIRED", "AGENT_UNAVAILABLE", "AGENT_ZONE_MISMATCH", "AGENT_AT_CAPACITY"] }],
    ["post", "/admin/orders/:number/reassign-delivery", "Revoke current assignment and assign a new delivery agent", { params: orderParams, body: deliveryOpsForms.reassignBody, data: "DeliveryAssignment", errors: ["NOT_FOUND", "CONFLICT", "CUSTODY_TRANSFER_REQUIRED", "AGENT_UNAVAILABLE", "AGENT_ZONE_MISMATCH", "AGENT_AT_CAPACITY"] }],
    ["post", "/admin/orders/:number/resolve-delivery-exception", "Resolve a failed delivery exception", { params: orderParams, body: deliveryOpsForms.resolveExceptionBody, data: "ExceptionResolved", errors: ["NOT_FOUND", "INVALID_ORDER_TRANSITION"] }],
    ["get", "/admin/cash-handovers", "List cash handover records", { query: deliveryOpsForms.handoverQuery, data: ["CashHandover"], paging: "pages" }],
    ["post", "/admin/cash-handovers", "Record a cash custody handover from an agent", { body: deliveryOpsForms.handoverCreate, status: 201, data: "CashHandover", errors: ["VALIDATION_ERROR", "CONFLICT"] }],
    ["post", "/admin/cash-handovers/:id/reconcile", "Reconcile or dispute a cash handover", { params: byId, body: deliveryOpsForms.handoverReconcile, data: "CashHandover", errors: ["NOT_FOUND", "CONFLICT"] }],
  ]),
  ...group("Menus and subscriptions", "admin", [
    ["get", "/admin/weekly-menus", "List weekly menus", { query: subscriptionForms.menuQuery, data: ["AdminWeeklyMenu"], paging: "pages" }],
    ["post", "/admin/weekly-menus", "Create a draft weekly menu", { body: subscriptionForms.menuCreate, status: 201, data: "AdminWeeklyMenu" }],
    ["get", "/admin/weekly-menus/:id", "Read a weekly menu", { params: byId, data: "AdminWeeklyMenu", errors: ["NOT_FOUND"] }],
    ["patch", "/admin/weekly-menus/:id", "Edit a weekly menu draft", { params: byId, body: subscriptionForms.menuUpdate, data: "AdminWeeklyMenu", errors: ["NOT_FOUND", "CATALOGUE_CHANGED", "MENU_ARCHIVED"] }],
    ["post", "/admin/weekly-menus/:id/publish", "Publish or schedule a weekly menu version", { params: byId, body: subscriptionForms.menuPublish, data: "AdminWeeklyMenu", errors: ["NOT_FOUND", "CATALOGUE_CHANGED", "MENU_ARCHIVED", "PUBLICATION_BLOCKED", "MENU_CONFLICT"] }],
    ["delete", "/admin/weekly-menus/:id", "Archive a weekly menu", { params: byId, body: subscriptionForms.versioned, data: "AdminWeeklyMenu", errors: ["NOT_FOUND", "CATALOGUE_CHANGED"] }],
    ["get", "/admin/box-plans", "List box plans", { query: subscriptionForms.planQuery, data: ["AdminBoxPlan"], paging: "pages" }],
    ["post", "/admin/box-plans", "Create a draft box plan", { body: subscriptionForms.planCreate, status: 201, data: "AdminBoxPlan", errors: ["CONFLICT"] }],
    ["get", "/admin/box-plans/:id", "Read a box plan", { params: byId, data: "AdminBoxPlan", errors: ["NOT_FOUND"] }],
    ["patch", "/admin/box-plans/:id", "Edit a box plan draft", { params: byId, body: subscriptionForms.planUpdate, data: "AdminBoxPlan", errors: ["NOT_FOUND", "CATALOGUE_CHANGED", "PLAN_ARCHIVED"] }],
    ["post", "/admin/box-plans/:id/publish", "Publish a box plan version", { params: byId, body: subscriptionForms.planPublish, data: "AdminBoxPlan", errors: ["NOT_FOUND", "CATALOGUE_CHANGED", "PLAN_ARCHIVED", "PUBLICATION_BLOCKED"] }],
    ["delete", "/admin/box-plans/:id", "Archive a box plan", { params: byId, body: subscriptionForms.versioned, data: "AdminBoxPlan", errors: ["NOT_FOUND", "CATALOGUE_CHANGED"] }],
    ["get", "/admin/subscriptions", "List and search subscriptions", { query: subscriptionForms.subscriptionsQuery, data: ["AdminSubscriptionRow"], paging: "pages" }],
    ["get", "/admin/subscriptions/summary", "Read subscription metrics from stored records", { data: "SubscriptionFigures" }],
    ["get", "/admin/subscriptions/forecast", "Forecast ingredient demand across orders, checkouts, and planned cycles", { query: subscriptionForms.forecastQuery, data: "IngredientForecast", errors: ["VALIDATION_ERROR"] }],
    ["get", "/admin/subscriptions/:id", "Read any subscription with cycles, consents, and job status", { params: byId, data: "AdminSubscription", errors: ["SUBSCRIPTION_NOT_FOUND"] }],
    ["post", "/admin/subscriptions/:id/reconcile", "Reconcile a subscription with the gateway and run due work", { params: byId, data: "AdminSubscription", errors: ["SUBSCRIPTION_NOT_FOUND", "PAYMENT_PROVIDER_UNAVAILABLE"] }],
  ]),
  ...group("Payments", "admin", [
    ["get", "/admin/payments", "List and search payments", { query: paymentForms.paymentsQuery, data: ["AdminPayment"], paging: "page" }],
    ["get", "/admin/payments/summary", "Read the totals of the payment records", { query: paymentForms.summaryQuery, data: "PaymentSummary", description: "Verified and received money from stored records. It does not describe bank settlements, fees, or revenue." }],
    ["get", "/admin/payments/:id", "Read a payment with its attempts, refunds, and history", { params: byId, data: "AdminPaymentDetail", errors: ["NOT_FOUND"] }],
    ["post", "/admin/payments/:id/reconcile", "Ask the gateway what happened to a payment", {
      params: byId, body: commerceForms.noFields, data: "AdminPaymentDetail", idempotent: "required", errors: ["NOT_FOUND", "PAYMENT_PROVIDER_UNAVAILABLE", "PAYMENT_CONFIGURATION_INVALID", "TRANSACTIONS_UNAVAILABLE", "INVALID_IDEMPOTENCY_KEY"],
      description: "Reads the gateway and applies what it reports, with the same rules as a webhook. It cannot set a status by hand.",
    }],
    ["get", "/admin/payments/:id/refunds", "List the refunds of a payment", { params: byId, data: ["PaymentRefund"], errors: ["NOT_FOUND"] }],
    ["post", "/admin/payments/:id/refunds", "Refund all or part of a payment", {
      params: byId, body: paymentForms.refundRequest, data: "PaymentRefund", status: 201, idempotent: "required",
      errors: ["NOT_FOUND", "PAYMENT_NOT_CAPTURED", "REFUND_NOT_ALLOWED", "REFUND_AMOUNT_EXCEEDED", "REFUND_ALREADY_REQUESTED", "PAYMENT_CONFIGURATION_INVALID", ...keyErrors, "TOO_BUSY", "TRANSACTIONS_UNAVAILABLE"],
      description: "The amount is set aside first, then the gateway is asked. The reply can be `pending`: a refund is `processed` only when the gateway says so. Cash on delivery is recorded as money already returned, and needs `offlineReference`. The same key and body answer 200 with the first refund.",
    }],
  ]),
  ...group("Payment gateway", "gateway", [
    ["post", "/payments/razorpay/webhook", "Receive a payment or refund event from Razorpay", {
      data: "WebhookReceipt", errors: ["PAYMENT_SIGNATURE_INVALID", "PAYMENT_CONFIGURATION_INVALID", "INVALID_JSON", "PAYLOAD_TOO_LARGE", "VALIDATION_ERROR"],
      description: "For Razorpay only. `X-Razorpay-Signature` is the HMAC-SHA256 of the raw body with the webhook secret. `X-Razorpay-Event-Id` makes a repeated delivery count once. Handles payment.authorized, payment.captured, payment.failed, order.paid, refund.created, refund.processed, refund.failed, and subscription.* events. It answers 200 after the event is stored.",
    }],
  ]),
  ...group("Inventory", "admin", [
    ["get", "/admin/inventory/summary", "Read the totals of the inventory", { data: "InventorySummary", description: "A value covers only batches with a known purchase cost. `complete` is false while any cost is missing." }],
    ["get", "/admin/inventory/check", "Compare the balances with the ledger and the reservations", { data: "StockCheck", description: "Reads only. A difference is reported and never repaired." }],
    ["get", "/admin/inventory/operators", "List administrators who moved stock", { data: ["Operator"] }],
    ["get", "/admin/inventory/ingredients", "List the stock of each ingredient", { query: stockForms.stockQuery, data: ["IngredientStock"], paging: "pages" }],
    ["get", "/admin/inventory/batches", "List and search batches", { query: stockForms.batchQuery, data: ["StockBatch"], paging: "pages" }],
    ["post", "/admin/inventory/batches", "Receive stock as a new batch", {
      body: stockForms.receiveBody, status: 201, data: "StockBatchDetail", idempotent: "operation", errors: ["CONFLICT", ...stockErrors],
      description: "The quantity must be exact to 0.001 g or ml, and whole for pieces and packs. `costMinor` is the price of the whole quantity. Repeating the same key and body returns the first batch with status 200.",
    }],
    ["get", "/admin/inventory/batches/:id", "Read a batch with the reservations that use it", { params: stockForms.params, data: "StockBatchDetail", errors: ["NOT_FOUND"] }],
    ["post", "/admin/inventory/batches/:id/adjust", "Correct the stock on hand, or record waste", {
      params: stockForms.params, body: stockForms.adjustBody, data: "StockBatchDetail", idempotent: "operation", errors: ["NOT_FOUND", "BATCH_CHANGED", "BATCH_CLOSED", "STOCK_RESERVED", ...stockErrors],
      description: "COUNT sends the counted quantity. The other types send the difference. Reserved stock is never taken away.",
    }],
    ["post", "/admin/inventory/batches/:id/status", "Quarantine, recall, reopen, or archive a batch", {
      params: stockForms.params, body: stockForms.statusBody, data: "StockBatchDetail", idempotent: "operation", errors: ["NOT_FOUND", "BATCH_CHANGED", "INVALID_BATCH_STATUS", "BATCH_NOT_EMPTY", ...stockErrors],
      description: "Quarantine and recall end temporary holds on the batch. Reservations of orders stay and need a decision. A recalled or expired batch can never become available again.",
    }],
    ["get", "/admin/inventory/movements", "List the stock ledger", { query: stockForms.movementQuery, data: ["StockMovement"], paging: "pages", description: "Dates are calendar dates in India, both included." }],
    ["get", "/admin/inventory/reservations", "List reservations", { query: stockForms.reservationQuery, data: ["StockReservation"], paging: "pages", description: "`attention=true` lists orders whose stock was quarantined, recalled, or has expired." }],
    ["get", "/admin/inventory/reservations/:id", "Read a reservation", { params: stockForms.params, data: "StockReservation", errors: ["NOT_FOUND"] }],
    ["post", "/admin/inventory/reservations/:id/reallocate", "Give an order other batches for the blocked ones", {
      params: stockForms.params, body: stockForms.noFields, data: "StockReservation", idempotent: "operation", errors: ["NOT_FOUND", "RESERVATION_CLOSED", "RESERVATION_NOT_BLOCKED", "STOCK_UNAVAILABLE", "STOCK_INCONSISTENT", ...stockErrors],
    }],
    ["get", "/admin/inventory/alerts", "List stock alerts", { query: stockForms.alertQuery, data: ["StockAlert"], paging: "pages", description: "Alerts close themselves when the condition ends." }],
    ["post", "/admin/inventory/alerts/:id/acknowledge", "Mark an alert as seen", { params: stockForms.params, body: stockForms.noFields, data: "Acknowledged", errors: ["NOT_FOUND"] }],
  ]),
];

const patterns = operations.map(({ method, path }) => ({
  method: method.toUpperCase(), pattern: new RegExp(`^/api/v1${path.replace(/:\w+/g, "[^/]+")}/?$`, "i"),
}));

export function allowedMethods(path) {
  const methods = new Set(patterns.filter(({ pattern }) => pattern.test(path)).map(({ method }) => method));
  if (methods.has("GET")) methods.add("HEAD");
  return [...methods];
}
