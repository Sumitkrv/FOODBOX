import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import mongoose from "mongoose";
import { connectDatabase, disconnectDatabase, isDatabaseReady } from "../src/config/database.js";
import { parseEnv } from "../src/config/env.js";
import { startServer } from "../src/lifecycle.js";
import * as models from "../src/models/index.js";

// Windows cannot deliver SIGTERM to a child process, so this test sends a message and the
// child raises the same event that the operating system would.
const signalBridge = `data:text/javascript,${encodeURIComponent(
  "process.on('message', (signal) => process.emit(signal, signal)); process.channel?.unref();",
)}`;

const mongoUri = process.env.FOODBOX_TEST_MONGODB_URI;
const needsMongo = { skip: !mongoUri && "Set FOODBOX_TEST_MONGODB_URI to a disposable replica set." };
const databaseName = () => `foodbox_lifecycle_test_${randomUUID().replaceAll("-", "")}`;
const unusedPort = async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => { probe.close(resolve); });
  return port;
};
function recorder() {
  const entries = [];
  const write = (level) => (fields, message) => entries.push({ level, message: message ?? fields, ...(message && fields) });
  return { entries, info: write("info"), warn: write("warn"), error: write("error") };
}
async function until(check, message, limit = 15_000) {
  const end = Date.now() + limit;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(100);
  }
  assert.fail(message);
}

// Sits between the API and MongoDB so a test can cut and restore the connection.
async function databaseProxy(target) {
  const sockets = new Set();
  let server;
  async function open(port = 0) {
    server = createServer((inbound) => {
      const outbound = connect(target.port, target.hostname);
      for (const [from, to] of [[inbound, outbound], [outbound, inbound]]) {
        sockets.add(from);
        from.pipe(to);
        from.on("error", () => to.destroy());
        from.on("close", () => { sockets.delete(from); to.destroy(); });
      }
    }).listen(port, "127.0.0.1");
    await once(server, "listening");
    return server.address().port;
  }
  async function close() {
    const closed = new Promise((resolve) => { server.close(resolve); });
    for (const socket of sockets) socket.destroy();
    await closed;
  }
  return { open, close };
}

test("startup stops after a limited number of attempts when MongoDB is unreachable", async () => {
  const config = parseEnv({
    NODE_ENV: "test", PORT: String(await unusedPort()), MONGODB_URI: `mongodb://127.0.0.1:${await unusedPort()}`, MONGODB_DB_NAME: "unreachable",
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: "500", MONGODB_CONNECT_ATTEMPTS: "2",
  });
  const logger = recorder();
  await assert.rejects(startServer(config, { logger }), /MongoDB is unavailable/);
  assert.equal(logger.entries.filter(({ attempt }) => attempt).length, 1, "Two attempts need one retry.");
  assert.ok(!JSON.stringify(logger.entries).includes("mongodb://"));
  assert.equal(mongoose.connection.readyState, 0);
});

test("overlapping connection requests share one connection, and unique fields hold in the database", needsMongo, async (t) => {
  const config = parseEnv({ NODE_ENV: "test", MONGODB_URI: mongoUri, MONGODB_DB_NAME: databaseName() });
  t.after(async () => {
    if (mongoose.connection.name === config.mongoDbName) await mongoose.connection.dropDatabase();
    await disconnectDatabase();
  });
  const first = connectDatabase(config);
  assert.equal(connectDatabase(config), first);
  await first;
  assert.equal(await isDatabaseReady(), true);

  const { AddOn, Category, Ingredient, User } = models;
  await Promise.all([AddOn, Category, Ingredient, User].map((Model) => Model.createIndexes()));
  const person = { name: "Test Person", passwordHash: "x" };
  await User.create({ ...person, email: "same@example.test" });
  await assert.rejects(User.create({ ...person, email: " SAME@example.test " }), { code: 11000 });
  for (const [Model, fields] of [[Category, {}], [Ingredient, { baseUnit: "g" }], [AddOn, { priceMinor: 100 }]]) {
    await Model.create({ slug: "same", name: "First", ...fields });
    await assert.rejects(Model.create({ slug: "same", name: "Second", ...fields }), { code: 11000 });
  }
  const [stored] = await User.find().lean();
  assert.ok(!("passwordHash" in stored));
});

test("readiness follows a lost and restored connection, and shutdown lets requests finish", needsMongo, async (t) => {
  const proxy = await databaseProxy(new URL(mongoUri));
  const proxyPort = await proxy.open();
  const config = parseEnv({
    NODE_ENV: "test", MONGODB_URI: `mongodb://127.0.0.1:${proxyPort}/?directConnection=true&heartbeatFrequencyMS=500`,
    MONGODB_DB_NAME: databaseName(), MONGODB_SERVER_SELECTION_TIMEOUT_MS: "1000", PORT: String(await unusedPort()),
  });
  const logger = recorder();
  const running = await startServer(config, { logger });
  t.after(async () => { await running.stop("test"); await proxy.close().catch(() => {}); });
  const get = (path) => fetch(`http://127.0.0.1:${config.port}/api/v1${path}`, { headers: { Connection: "close" } });
  const readyIs = (status) => async () => (await get("/health/ready")).status === status;

  assert.equal((await get("/health/ready")).status, 200);
  await proxy.close();
  await until(readyIs(503), "Readiness stayed up without a database.");
  assert.equal((await get("/health/live")).status, 200);
  const lost = await get("/categories");
  assert.equal(lost.status, 503);
  assert.equal((await lost.json()).error.code, "DATABASE_UNAVAILABLE");
  await proxy.open(proxyPort);
  await until(readyIs(200), "Readiness did not recover.");
  assert.equal((await get("/categories")).status, 200);
  assert.ok(logger.entries.some(({ message }) => message === "MongoDB disconnected"));

  // A request that has started is answered even though shutdown begins first.
  const raw = connect(config.port, "127.0.0.1");
  await once(raw, "connect");
  let answer = "";
  raw.on("data", (chunk) => { answer += chunk; });
  raw.write("GET /api/v1/health/ready HTTP/1.1\r\nHost: localhost\r\n");
  await delay(100);
  const stopped = running.stop("test");
  assert.equal(running.stop("again"), stopped, "A second signal joins the first shutdown.");
  raw.write("Connection: close\r\n\r\n");
  await once(raw, "close");
  assert.match(answer, /^HTTP\/1\.1 503/, "Readiness is off while the server drains.");
  assert.equal(await stopped, true);
  await assert.rejects(get("/health/live"));
  assert.equal(mongoose.connection.readyState, 0);
  assert.equal(mongoose.connection.listenerCount("disconnected"), 0);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  test(`the API process exits cleanly on ${signal}`, needsMongo, async (t) => {
    const port = await unusedPort();
    const child = spawn(process.execPath, ["--import", signalBridge, "src/server.js"], {
      cwd: new URL("..", import.meta.url), stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: { ...process.env, NODE_ENV: "development", LOG_LEVEL: "info", HOST: "127.0.0.1", PORT: String(port), MONGODB_URI: mongoUri, MONGODB_DB_NAME: databaseName() },
    });
    t.after(() => { if (child.exitCode === null) child.kill(); });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
    await until(() => output.includes("FOODBOX API listening"), "The API did not start.", 60_000);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/v1/health/ready`)).status, 200);
    child.send(signal);
    const [code] = await once(child, "exit");
    assert.equal(code, 0, output);
    assert.match(output, /FOODBOX API stopped/);
    assert.ok(!output.includes(mongoUri));
  });
}
