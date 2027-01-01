import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { hash } from "@node-rs/argon2";
import { parseEnv } from "../src/config/env.js";
import { createPasswords } from "../src/services/passwords.js";
import { deviceLabel } from "../src/utils/device.js";
import { createPrompt } from "../src/utils/terminal-prompt.js";
import { password as passwordRule } from "../src/validators/auth.js";

const config = parseEnv({ NODE_ENV: "test" });
const accepts = (value) => passwordRule.safeParse(value).success;

test("password rules use length, allow any characters, and never cut a password short", async () => {
  assert.equal(accepts("a".repeat(7)), false);
  assert.equal(accepts("a".repeat(8)), true);
  assert.equal(accepts("a".repeat(128)), true);
  assert.equal(accepts("a".repeat(129)), false);
  assert.equal(accepts("पनीर मसाला खाना 🍛🍛"), true);
  assert.equal(accepts("🍛".repeat(7)), false, "Emoji count as one character each.");
  assert.equal(accepts("🍛".repeat(8)), true, "Emoji count as one character each.");
  const passwords = createPasswords(config);
  const long = `${"long phrase ".repeat(9)}ending one`;
  const stored = await passwords.hash(long);
  assert.equal((await passwords.verify(stored, long)).correct, true);
  assert.equal((await passwords.verify(stored, long.replace("ending one", "ending two"))).correct, false, "Characters after byte 72 count.");
  const composed = "café au lait every day", decomposed = composed.normalize("NFD");
  assert.equal((await passwords.verify(await passwords.hash(composed), decomposed)).correct, true);
});

test("hash settings upgrade, and missing accounts take a similar time", async () => {
  const passwords = createPasswords({ ...config, argon2: { memoryKib: 19_456, passes: 3 } });
  const older = await hash("an older stored password", { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
  assert.deepEqual(await passwords.verify(older, "an older stored password"), { correct: true, outdated: true });
  assert.deepEqual(await passwords.verify(await passwords.hash("a new password here"), "a new password here"), { correct: true, outdated: false });
  assert.deepEqual(await passwords.verify(undefined, "anything"), { correct: false, outdated: false });
  const time = async (stored) => {
    const begin = performance.now();
    for (let count = 0; count < 8; count += 1) await passwords.verify(stored, "a wrong password");
    return performance.now() - begin;
  };
  const [real, missing] = [await time(older), await time(undefined)];
  assert.ok(missing > real * 0.4, `Missing accounts answered in ${Math.round(missing)} ms, real ones in ${Math.round(real)} ms.`);
  assert.throws(() => parseEnv({ ARGON2_MEMORY_KIB: "1024" }), /ARGON2_MEMORY_KIB/);
});

test("the breach check shares only a hash prefix and never blocks people when it is down", async () => {
  const secret = "a phrase that leaked once";
  const digest = createHash("sha1").update(secret).digest("hex").toUpperCase();
  const requests = [];
  const settings = { ...config, passwordBreachCheck: true };
  const online = createPasswords(settings, { fetch: async (url) => {
    requests.push(url);
    return new Response(`${digest.slice(5)}:12\r\n${"0".repeat(35)}:0`);
  } });
  await assert.rejects(online.assertAcceptable(secret), { code: "WEAK_PASSWORD" });
  await online.assertAcceptable("a phrase nobody has leaked");
  assert.equal(requests[0], `https://api.pwnedpasswords.com/range/${digest.slice(0, 5)}`);
  const warnings = [];
  const offline = createPasswords(settings, { fetch: async () => { throw new Error("offline"); }, logger: { warn: (fields) => warnings.push(fields) } });
  await offline.assertAcceptable(secret);
  assert.equal(warnings.length, 1);
  await createPasswords(config, { fetch: () => assert.fail("The check is off by default.") }).assertAcceptable(secret);
  await assert.rejects(createPasswords(config).assertAcceptable("priya sharma 123456", { name: "Priya Sharma", email: "p@example.test" }), { code: "WEAK_PASSWORD" });
});

test("secret answers in the terminal are never shown", async () => {
  const input = new PassThrough(), output = new PassThrough();
  let shown = "";
  output.on("data", (chunk) => { shown += chunk; });
  const prompt = createPrompt({ input, output });
  const name = prompt.ask("Full name");
  input.write("Asha\r");
  assert.equal(await name, "Asha");
  const answer = prompt.askSecret("Password");
  input.write("hidden phrase here\r");
  assert.equal(await answer, "hidden phrase here");
  const next = prompt.ask("Email");
  input.write("asha@example.test\r");
  assert.equal(await next, "asha@example.test");
  prompt.close();
  assert.ok(shown.includes("Asha") && shown.includes("Password: ") && shown.includes("asha@example.test"));
  assert.ok(!shown.includes("hidden"), shown);
});

test("device labels stay general", () => {
  assert.deepEqual(deviceLabel("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/140.0 Mobile Safari/537.36"), { browser: "Chrome", system: "Android" });
  assert.deepEqual(deviceLabel("Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36 Edg/140.0"), { browser: "Microsoft Edge", system: "Windows" });
  assert.deepEqual(deviceLabel(undefined), { browser: undefined, system: undefined });
});
