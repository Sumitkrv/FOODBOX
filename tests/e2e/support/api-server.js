// Runs the real API against a throwaway database on the replica set named by
// FOODBOX_TEST_MONGODB_URI. The `foodbox_e2e` database is dropped on every start.
import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createApp } from "../../../server/src/app.js";
import { connectDatabase } from "../../../server/src/config/database.js";
import { parseEnv } from "../../../server/src/config/env.js";
import * as models from "../../../server/src/models/index.js";
import { prepareCatalogSeed, writeCatalogSeed } from "../../../server/src/services/catalog-seed.js";
import { createAuthMailer } from "../../../server/src/services/auth-mail.js";
import { createGoogleIdentity } from "../../../server/src/services/google-identity.js";
import { createPasswords } from "../../../server/src/services/passwords.js";
import { memoryMedia } from "../../../server/test-support/catalogue.js";
import { googleClient, startFakeGoogle } from "../../../server/test-support/fake-google.js";
import { dayAfter, dayOf, momentOf } from "../../../server/src/utils/india-time.js";
import { testSlot, testZone } from "../../../server/test-support/delivery.js";
import { fakeRazorpay, testSettings } from "../../../server/test-support/fake-razorpay.js";
import { addTestCatalogue } from "./catalogue-fixtures.js";
import { accounts, apiPort, databaseName, gatewayPort, googlePort, mailFolder, origin, password, payApiPort, payOrigin } from "./fixtures.js";

const settings = {
  NODE_ENV: "test", PORT: String(apiPort), LOG_LEVEL: "silent",
  MONGODB_URI: process.env.FOODBOX_TEST_MONGODB_URI, MONGODB_DB_NAME: databaseName,
  AUTH_SECRET: randomBytes(32).toString("base64url"), APP_ORIGIN: origin, RATE_LIMIT_MAX: "100000", CHECKOUT_TAX_MODE: "inclusive", ORDER_COD_ENABLED: "true",
  AUTH_EMAIL_MODE: "preview", GOOGLE_CLIENT_ID: googleClient.clientId, GOOGLE_CLIENT_SECRET: googleClient.clientSecret,
};
const config = parseEnv(settings);

await connectDatabase(config);
await models.User.db.dropDatabase();
await Promise.all(Object.values(models).map((model) => model.createIndexes()));
await writeCatalogSeed(await prepareCatalogSeed({ publish: true }));
const passwordHash = await createPasswords(config).hash(password);
const staff = { admin: "ADMIN", agent: "DELIVERY_AGENT" };
await models.User.create(Object.entries(accounts).map(([name, email]) => ({
  name, email, passwordHash, status: "ACTIVE", emailVerifiedAt: new Date(), role: staff[name] ?? "CUSTOMER",
})));
await addTestCatalogue((await models.User.findOne({ role: "ADMIN" }))._id);
// The delivery area of the older tests. The checkout tests set up their own.
await testSlot(await testZone(), { startsAt: momentOf(dayAfter(dayOf(new Date()), 2), "18:00"), hours: 2, capacity: 100 });

// Emails become local files, and a stand-in that follows Google's protocol replaces Google.
await rm(mailFolder, { recursive: true, force: true });
const provider = await startFakeGoogle({ port: googlePort });
provider.use({ sub: "e2e-google-person", email: "google-person@foodbox.example.test", name: "Google Person" });
createApp(config, {
  sendMail: createAuthMailer(config, { folder: mailFolder }),
  google: createGoogleIdentity(config, { issuer: provider.issuer, insecure: true }),
  // A stand-in for the image service. It checks and converts pictures like the real path, but keeps them in memory.
  media: memoryMedia(), limitScale: 1000,
}).listen(apiPort, "127.0.0.1");

/*
 * Online payment, for payments.spec.js only. The API is real. The gateway is a stand-in inside this
 * process, so nothing here says how Razorpay itself behaves.
 */
const gateway = fakeRazorpay();
createApp(parseEnv({ ...settings, ...testSettings, PORT: String(payApiPort), APP_ORIGIN: payOrigin }), { paymentFetch: gateway.fetch, limitScale: 1000 }).listen(payApiPort, "127.0.0.1");

/** Delivers a signed message, as the gateway would. */
const notify = async (event, entities) => {
  const { body, headers } = gateway.webhook(event, entities);
  return (await fetch(`http://127.0.0.1:${payApiPort}/api/v1/payments/razorpay/webhook`, { method: "POST", headers, body })).status;
};
/** What the tests ask of the stand-in: what a customer does in the payment window, and what arrives later. */
const controls = {
  pay({ providerOrderId, status }) {
    const payment = gateway.pay(providerOrderId, { status });
    return { razorpay_payment_id: payment.id, razorpay_order_id: providerOrderId, razorpay_signature: gateway.signature(providerOrderId, payment.id) };
  },
  async capture({ paymentId }) {
    return { status: await notify("payment.captured", { payment: gateway.capture(paymentId) }) };
  },
  async processRefunds({ paymentId }) {
    const waiting = [...gateway.refunds.values()].filter((refund) => refund.payment_id === paymentId && refund.status === "pending");
    for (const refund of waiting) await notify("refund.processed", { refund: gateway.settleRefund(refund.id) });
    return { processed: waiting.length };
  },
};
createServer(async (request, response) => {
  try {
    let text = "";
    for await (const chunk of request) text += chunk;
    response.end(JSON.stringify(await controls[request.url.slice(1)](JSON.parse(text))));
  } catch (error) {
    response.statusCode = 500;
    response.end(JSON.stringify({ error: error.message }));
  }
}).listen(gatewayPort, "127.0.0.1");
