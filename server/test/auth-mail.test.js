import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { parseEnv } from "../src/config/env.js";
import { accountMailer, createAuthMailer, renderMessage } from "../src/services/auth-mail.js";

test("account mail reaches a local SMTP server as text and HTML", async (t) => {
  const message = [];
  const server = createServer((socket) => {
    let buffer = "";
    let collecting = false;
    socket.write("220 localhost SMTP ready\r\n");
    socket.on("data", (chunk) => {
      buffer += chunk.toString();
      let end = buffer.indexOf("\r\n");
      while (end >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (line === ".") {
          collecting = false;
          socket.write("250 message accepted\r\n");
        } else if (collecting) {
          message.push(line);
        } else if (line === "DATA") {
          collecting = true;
          socket.write("354 enter message\r\n");
        } else if (line === "QUIT") {
          socket.end("221 goodbye\r\n");
        } else {
          socket.write("250 accepted\r\n");
        }
        end = buffer.indexOf("\r\n");
      }
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const send = createAuthMailer({
    environment: "development", emailMode: "smtp",
    smtp: { host: "127.0.0.1", port: server.address().port, secure: false, from: "orders@example.test" },
  });
  const delivery = await send({ to: "recipient@example.test", subject: "Verify your email", text: "Test message.", html: "<p>Test page.</p>" });
  assert.deepEqual(delivery.accepted, ["recipient@example.test"]);
  assert.match(message.join("\n"), /multipart\/alternative[^]*text\/plain[^]*text\/html/);
  assert.ok(message.includes("Test message."));
});

test("messages carry the link, escape it, and never mention private details", () => {
  const url = "https://store.example.test/verify-email#token=abc&x=<script>";
  const { subject, text, html } = renderMessage("verify_email", { url });
  assert.equal(subject, "Verify your FOODBOX email");
  assert.ok(text.includes(url));
  assert.ok(!html.includes("<script>"));
  assert.match(html, /viewport/);
  for (const kind of ["password_changed", "account_exists", "google_linked"]) {
    const message = renderMessage(kind, { appOrigin: "https://store.example.test" });
    assert.match(message.text, /https:\/\/store\.example\.test\/(forgot-password|login)/);
    assert.doesNotMatch(message.text, /undefined|token/);
  }
});

test("temporary mail failures are retried, permanent ones are not, and links stay out of the logs", async () => {
  const lines = [];
  const logger = { warn: (fields, text) => lines.push(JSON.stringify([fields, text])), error: (fields, text) => lines.push(JSON.stringify([fields, text])) };
  const attempts = { temporary: 0, permanent: 0 };
  const mailer = (kind, code) => accountMailer(async () => {
    attempts[kind] += 1;
    if (kind === "permanent" || attempts[kind] < 3) throw Object.assign(new Error("secret-token in message"), { responseCode: code });
  }, { appOrigin: "https://store.example.test", logger, retryDelays: [5, 5] });
  for (const [kind, code] of [["temporary", 451], ["permanent", 550]]) mailer(kind, code).send("verify_email", "a@example.test", { url: "https://store.example.test/#token=secret-token" });
  await wait(150);
  assert.deepEqual(attempts, { temporary: 3, permanent: 1 });
  assert.equal(lines.length, 3);
  assert.doesNotMatch(lines.join(), /secret-token|a@example/);
});

test("preview mode writes pages locally and is refused in production", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "foodbox-mail-"));
  t.after(() => rm(folder, { recursive: true }));
  const config = parseEnv({ AUTH_EMAIL_MODE: "preview" });
  const logged = [];
  await createAuthMailer(config, { folder, logger: { info: (fields) => logged.push(JSON.stringify(fields)) } })({ to: "a@example.test", ...renderMessage("verify_email", { url: "https://store.example.test/#token=preview" }) });
  const [file] = await readdir(folder);
  assert.match(await readFile(join(folder, file), "utf8"), /token=preview/);
  assert.doesNotMatch(logged.join(), /token=preview/);
  assert.equal(createAuthMailer(parseEnv({})), undefined);
  assert.throws(() => parseEnv({ NODE_ENV: "production", AUTH_EMAIL_MODE: "preview" }), /AUTH_EMAIL_MODE Use smtp in production/);
});
