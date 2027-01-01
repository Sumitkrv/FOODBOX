// Starts the real API on a temporary database. Files here are not tests, so they live outside `test/`.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectDatabase, disconnectDatabase } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";
import * as models from "../src/models/index.js";
import { createPasswords } from "../src/services/passwords.js";

export const mongoUri = process.env.FOODBOX_TEST_MONGODB_URI;
export const needsMongo = { skip: !mongoUri && "Set FOODBOX_TEST_MONGODB_URI to a disposable MongoDB replica set." };
export const origin = "https://store.example.test";
export const password = "correct horse battery staple";

export function browser(base, previous = new Map(), agent = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36") {
  const cookies = new Map(previous);
  async function request(path, { body, method = "GET", headers = {}, redirect } = {}) {
    const response = await fetch(base + path, {
      method, redirect,
      headers: {
        ...(method !== "GET" && { Origin: origin }), "User-Agent": agent,
        Cookie: [...cookies].map(([key, value]) => `${key}=${value}`).join("; "),
        ...(body && { "Content-Type": "application/json" }), ...headers,
      },
      body: body && JSON.stringify(body),
    });
    for (const entry of response.headers.getSetCookie()) {
      const [, key, value] = entry.match(/^([^=]+)=([^;]*)/);
      if (value) cookies.set(key, value); else cookies.delete(key);
    }
    const text = await response.text();
    const reply = text && response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : {};
    return { status: response.status, headers: response.headers, data: reply.data, error: reply.error, body: text };
  }
  async function send(method, path, body, headers) {
    const { data } = await request("/auth/csrf");
    return request(path, { method, body, headers: { "X-CSRF-Token": data.csrfToken, ...headers } });
  }
  return { cookies, request, send, post: (path, body) => send("POST", path, body) };
}

export async function startApi(t, name, { env = {}, dependencies = {} } = {}) {
  const database = `foodbox_${name}_test_${randomUUID().replaceAll("-", "")}`;
  const settings = {
    NODE_ENV: "test", LOG_LEVEL: "silent", MONGODB_URI: mongoUri, MONGODB_DB_NAME: database,
    AUTH_SECRET: randomBytes(32).toString("base64url"), APP_ORIGIN: origin, RATE_LIMIT_MAX: "5000", CHECKOUT_TAX_MODE: "inclusive", ORDER_COD_ENABLED: "true", ...env,
  };
  const config = parseEnv(settings);
  t.after(async () => {
    try {
      if (mongoose.connection.readyState === 1 && mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    } finally {
      await disconnectDatabase();
    }
  });
  await connectDatabase(config);
  await Promise.all(Object.values(models).map((model) => model.createIndexes()));
  const messages = [];

  async function listen(settingsForApp = config, extra = {}) {
    const server = createApp(settingsForApp, {
      sendMail: async (message) => { messages.push(message); }, limitScale: 100, ...dependencies, ...extra,
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }));
    return `http://127.0.0.1:${server.address().port}/api/v1`;
  }
  const base = await listen();
  const passwordHash = await createPasswords(config).hash(password);

  // Waits for a message that matches and removes it from the list.
  async function mail(to, subject) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const index = messages.findIndex((message) => message.to === to && subject.test(message.subject));
      if (index >= 0) return messages.splice(index, 1)[0];
      await wait(20);
    }
    return assert.fail(`Expected an email "${subject}" to ${to}`);
  }
  return {
    base, config, settings, listen, mail, messages, models, passwordHash,
    async linkToken(to, subject) {
      const link = (await mail(to, subject)).text.match(/https:\/\/\S+#token=\S+/)[0];
      const url = new URL(link);
      assert.equal(url.origin, origin);
      assert.equal(url.search, "", "The token must not be in the part that servers log.");
      return new URLSearchParams(url.hash.slice(1)).get("token");
    },
    // Lets a test ask for another link without waiting for the one-minute cooldown.
    skipCooldown: () => models.AuthToken.collection.updateMany({}, { $set: { updatedAt: new Date(0) } }),
    account: (email, fields = {}) => models.User.create({
      name: "Test Person", email, passwordHash, status: "ACTIVE", emailVerifiedAt: new Date(), ...fields,
    }),
    async login(email, { remember, secret = password, agent } = {}) {
      const client = browser(base, undefined, agent);
      const response = await client.post("/auth/login", { email, password: secret, ...(remember !== undefined && { remember }) });
      assert.equal(response.status, 200, JSON.stringify(response.error));
      return Object.assign(client, { user: response.data.user, response });
    },
  };
}
