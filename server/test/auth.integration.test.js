import assert from "node:assert/strict";
import { test } from "node:test";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import { parseEnv } from "../src/config/env.js";
import { tokenDigest } from "../src/utils/auth-crypto.js";
import { browser, needsMongo, origin, password, startApi } from "../test-support/api.js";

const newPassword = "another long phrase for tests";
const verifySubject = /^Verify your/;
const resetSubject = /^Reset your/;

test("accounts, sessions, and recovery against MongoDB", needsMongo, async (t) => {
  const api = await startApi(t, "auth");
  const { base, config, models } = api;
  const { AuthToken, SecurityEvent, Session, User } = models;
  const codes = (results) => results.map(({ status, error }) => error?.code ?? status).sort();
  const eventTypes = async (user) => (await SecurityEvent.find({ user }).sort({ _id: 1 })).map(({ type }) => type);

  await t.test("registration validates input and never accepts privileged fields", async () => {
    const guest = browser(base);
    const valid = { name: "New Person", email: "new@example.test", password };
    for (const [change, field] of [
      [{ email: "not-an-email" }, "body.email"], [{ password: "short" }, "body.password"], [{ password: "a".repeat(129) }, "body.password"],
      [{ name: " " }, "body.name"], [{ phone: "12345" }, "body.phone"],
    ]) {
      const { status, error } = await guest.post("/auth/register", { ...valid, ...change });
      assert.equal(status, 422, field);
      assert.ok(error.details.some((detail) => detail.field === field), field);
    }
    for (const field of ["role", "isAdmin", "permissions", "accountStatus", "status", "emailVerified", "emailVerifiedAt", "passwordHash", "googleId"]) {
      assert.equal((await guest.post("/auth/register", { ...valid, [field]: field === "role" ? "ADMIN" : true })).status, 422, field);
    }
    for (const weak of ["password12345678", "new new new new new", "foodboxfoodbox123", "aaaaaaaaaaaaaaaaaaaa"]) {
      assert.equal((await guest.post("/auth/register", { ...valid, password: weak })).error.code, "WEAK_PASSWORD", weak);
    }
    assert.equal(await User.countDocuments(), 0);
  });

  await t.test("registration, one-click verification in the same browser, and sign-in", async () => {
    const person = browser(base);
    const email = "first@example.test";
    const registered = await person.post("/auth/register", { name: "First Person", email: " First@Example.TEST ", phone: "+919000000000", password });
    assert.equal(registered.status, 202);
    const user = await User.findOne({ email }).select("+passwordHash");
    assert.deepEqual([user.role, user.status, user.phone], ["CUSTOMER", "PENDING_VERIFICATION", "+919000000000"]);
    assert.match(user.passwordHash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);

    assert.equal((await person.post("/auth/login", { email, password })).error.code, "EMAIL_NOT_VERIFIED");
    assert.equal((await person.post("/auth/login", { email, password: "wrong password" })).error.code, "INVALID_CREDENTIALS");
    const token = await api.linkToken(email, verifySubject);
    const stored = await AuthToken.findOne({ user: user.id }).select("+digest");
    assert.equal(stored.digest, tokenDigest(token));
    assert.ok(stored.expiresAt - Date.now() > 23 * 3_600_000 && stored.expiresAt - Date.now() <= 24 * 3_600_000);

    assert.equal((await person.post("/auth/reset-password", { token, password: newPassword })).error.code, "INVALID_LINK", "A verification link cannot reset a password.");
    assert.equal((await person.post("/auth/verify-email", { token })).status, 200);
    assert.equal((await person.post("/auth/verify-email", { token })).error.code, "INVALID_LINK");
    assert.equal((await User.findById(user.id)).status, "ACTIVE");
    const session = await api.login(email);
    assert.deepEqual(session.user, {
      id: user.id, name: "First Person", email, phone: "+919000000000", phoneVerified: false, imageUrl: null, emailVerified: true, createdAt: user.createdAt.toISOString(), role: "CUSTOMER", signInMethods: ["password"],
    });
    assert.doesNotMatch(session.response.body, /passwordHash|token|sessionVersion|argon2/i);
    assert.deepEqual(await eventTypes(user.id), ["ACCOUNT_REGISTERED", "LOGIN_FAILED", "LOGIN_FAILED", "EMAIL_VERIFIED", "LOGIN_SUCCEEDED"]);
  });

  await t.test("somebody else's registration cannot plant a password in the mailbox owner's account", async () => {
    const attacker = browser(base), owner = browser(base);
    const email = "victim@example.test";
    await attacker.post("/auth/register", { name: "Attacker", email, password });
    const token = await api.linkToken(email, verifySubject);
    assert.equal((await owner.post("/auth/verify-email", { token })).error.code, "PASSWORD_REQUIRED");
    assert.equal((await User.findOne({ email })).status, "PENDING_VERIFICATION");
    assert.equal((await owner.post("/auth/verify-email", { token, password: "tiny" })).status, 422);
    assert.equal((await owner.post("/auth/verify-email", { token, password: newPassword })).status, 200);
    assert.equal((await attacker.post("/auth/login", { email, password })).error.code, "INVALID_CREDENTIALS");
    await api.login(email, { secret: newPassword });
  });

  await t.test("duplicate registrations look identical and never create a second account", async () => {
    const email = "twice@example.test";
    const details = { name: "Twice", email, password };
    const replies = await Promise.all(Array.from({ length: 3 }, () => browser(base).post("/auth/register", details)));
    assert.ok(replies.every(({ status }) => status === 202));
    assert.equal(new Set(replies.map(({ data }) => JSON.stringify(data))).size, 1);
    assert.equal(await User.countDocuments({ email }), 1);
    const first = await api.linkToken(email, verifySubject);

    await browser(base).post("/auth/resend-verification", { email });
    assert.equal(api.messages.length, 0, "A second link within a minute is not sent.");
    await api.skipCooldown();
    await browser(base).post("/auth/resend-verification", { email });
    const second = await api.linkToken(email, verifySubject);
    const guest = browser(base);
    assert.equal((await guest.post("/auth/verify-email", { token: first, password })).error.code, "INVALID_LINK", "A new link replaces the old one.");
    const parallel = await Promise.all(Array.from({ length: 4 }, () => browser(base).post("/auth/verify-email", { token: second, password })));
    assert.equal(parallel.filter(({ status }) => status === 200).length, 1);
    assert.equal(parallel.filter(({ error }) => error?.code === "INVALID_LINK").length, 3);

    assert.equal((await guest.post("/auth/register", details)).status, 202);
    assert.match((await api.mail(email, /already have/)).text, /Nothing has changed/);
  });

  await t.test("expired, malformed, and suspended verification attempts fail", async () => {
    const email = "slow@example.test";
    const guest = browser(base);
    await guest.post("/auth/register", { name: "Slow", email, password });
    const token = await api.linkToken(email, verifySubject);
    assert.equal((await guest.post("/auth/verify-email", { token: "x".repeat(43) })).error.code, "INVALID_LINK");
    assert.equal((await guest.post("/auth/verify-email", { token: "short" })).status, 422);
    await AuthToken.updateOne({ digest: tokenDigest(token) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await guest.post("/auth/verify-email", { token })).error.code, "INVALID_LINK");
    await AuthToken.updateOne({ digest: tokenDigest(token) }, { $set: { expiresAt: new Date(Date.now() + 60_000) } });
    await User.updateOne({ email }, { $set: { status: "SUSPENDED" } });
    assert.equal((await guest.post("/auth/verify-email", { token })).error.code, "INVALID_LINK");
    assert.equal((await User.findOne({ email })).status, "SUSPENDED");
    api.messages.length = 0;
    await api.skipCooldown();
    for (const path of ["/auth/resend-verification", "/auth/forgot-password"]) await guest.post(path, { email });
    assert.equal(api.messages.length, 0);
  });

  await t.test("sign-in failures reveal nothing, and closed accounts stay closed", async () => {
    await api.account("known@example.test");
    await api.account("suspended@example.test", { status: "SUSPENDED" });
    await api.account("gone@example.test", { status: "DEACTIVATED" });
    await api.account("google-only@example.test", { passwordHash: undefined, googleId: "google-only" });
    const guest = browser(base);
    const wrong = await guest.post("/auth/login", { email: "known@example.test", password: "wrong" });
    for (const [email, secret] of [["missing@example.test", "wrong"], ["suspended@example.test", password], ["gone@example.test", password], ["google-only@example.test", password]]) {
      const reply = await guest.post("/auth/login", { email, password: secret });
      assert.equal(reply.status, 401);
      assert.deepEqual(reply.error, wrong.error, email);
    }
    assert.equal((await guest.post("/auth/login", { email: { $ne: "" }, password })).status, 422);
    assert.equal(guest.cookies.has("foodbox-rt"), false);
  });

  await t.test("old bcrypt passwords still work once and are upgraded to Argon2id", async () => {
    const legacy = "Older pass 12";
    const user = await api.account("legacy@example.test", { passwordHash: await bcrypt.hash(legacy, 10) });
    await api.login(user.email, { secret: legacy });
    const upgraded = await User.findById(user.id).select("+passwordHash");
    assert.match(upgraded.passwordHash, /^\$argon2id\$/);
    assert.ok(upgraded.lastLoginAt);
    await api.login(user.email, { secret: legacy });
  });

  await t.test("cookies: session-only by default, persistent with remember me, strict in production", async () => {
    await api.account("cookies@example.test");
    const setCookies = ({ response }) => response.headers.getSetCookie().filter((cookie) => /foodbox-(at|rt)=/.test(cookie));
    const standard = await api.login("cookies@example.test");
    assert.equal(setCookies(standard).length, 2);
    for (const cookie of setCookies(standard)) {
      assert.match(cookie, /HttpOnly/);
      assert.match(cookie, /SameSite=Lax/);
      assert.doesNotMatch(cookie, /Max-Age|Expires|Domain/i);
    }
    const remembered = await api.login("cookies@example.test", { remember: true });
    const refreshCookie = setCookies(remembered).find((cookie) => cookie.includes("-rt="));
    assert.ok(Math.abs(Number(refreshCookie.match(/Max-Age=(\d+)/)[1]) - 30 * 86_400) < 60);
    const days = async (client) => {
      const { expiresAt, createdAt } = await Session.findOne({ tokenDigest: tokenDigest(client.cookies.get("foodbox-rt")) });
      return Math.round((expiresAt - createdAt) / 86_400_000);
    };
    assert.deepEqual([await days(standard), await days(remembered)], [7, 30]);

    const live = parseEnv({ ...api.settings, NODE_ENV: "production", SMTP_HOST: "smtp.example.test", MAIL_FROM: "orders@example.test" });
    const visitor = browser(await api.listen(live));
    const reply = await visitor.post("/auth/login", { email: "cookies@example.test", password });
    assert.equal(reply.status, 200);
    for (const cookie of reply.headers.getSetCookie()) {
      assert.match(cookie, /^__Host-foodbox-(at|rt)=/);
      assert.match(cookie, /; Path=\/.*HttpOnly; Secure; SameSite=Lax/);
      assert.doesNotMatch(cookie, /Domain/i);
    }
  });

  await t.test("access tokens must be genuine, current, and tied to a live session", async () => {
    const user = await api.account("tokens@example.test");
    const client = await api.login(user.email);
    const session = await Session.findOne({ user: user.id });
    const make = ({ issuer = "foodbox-api", audience = "foodbox-web", typ = "at+jwt", key = config.authSecret, lifetime = "60s", sid = session.id, sub = user.id, extra } = {}) =>
      new SignJWT({ sid, jti: "test", ...extra }).setProtectedHeader({ alg: "HS256", typ }).setIssuer(issuer).setAudience(audience).setSubject(sub)
        .setIssuedAt().setExpirationTime(lifetime).sign(key);
    const check = async (token) => {
      const probe = browser(base, new Map([["foodbox-at", token]]));
      return (await probe.request("/auth/me")).status;
    };
    assert.equal(await check(await make()), 200);
    for (const [name, options] of Object.entries({
      expired: { lifetime: "-1s" }, signature: { key: Buffer.alloc(32, 1) }, issuer: { issuer: "someone-else" }, audience: { audience: "another-app" },
      type: { typ: "JWT" }, session: { sid: "f".repeat(24) }, owner: { sub: "f".repeat(24) },
    })) assert.equal(await check(await make(options)), 401, name);
    const [header, payload] = (await make()).split(".");
    const unsigned = `${Buffer.from('{"alg":"none","typ":"at+jwt"}').toString("base64url")}.${payload}.`;
    for (const token of ["", "nonsense", `${header}.${payload}.`, unsigned, "a".repeat(5000)]) assert.equal(await check(token), 401);
    const elevated = browser(base, new Map([["foodbox-at", await make({ extra: { role: "ADMIN" } })]]));
    assert.equal((await elevated.request("/admin/overview")).status, 403, "A role inside a token has no effect.");
    await client.post("/auth/logout");
    assert.equal(await check(await make()), 401, "A valid token stops working when its session ends.");
  });

  await t.test("refresh rotates the token, and replaying an old one ends only that device", async () => {
    const user = await api.account("rotate@example.test");
    const client = await api.login(user.email);
    const other = await api.login(user.email);
    const stolen = browser(base, client.cookies);
    const before = client.cookies.get("foodbox-rt");
    client.cookies.delete("foodbox-at");
    assert.equal((await client.request("/auth/me")).error.code, "AUTH_REQUIRED");
    assert.equal((await client.post("/auth/refresh")).status, 200);
    assert.notEqual(client.cookies.get("foodbox-rt"), before);
    assert.equal((await client.request("/auth/me")).status, 200);
    const session = await Session.findOne({ tokenDigest: tokenDigest(client.cookies.get("foodbox-rt")) }).select("+previousDigests");
    assert.equal(session.generation, 1);
    assert.deepEqual([...session.previousDigests], [tokenDigest(before)]);

    const random = browser(base, new Map([["foodbox-rt", "r".repeat(43)]]));
    assert.equal((await random.post("/auth/refresh")).error.code, "AUTH_REQUIRED");
    assert.equal((await client.request("/auth/me")).status, 200, "A random token must not end real sessions.");

    await Session.updateOne({ _id: session.id }, { $set: { rotatedAt: new Date(Date.now() - 11_000) } });
    assert.equal((await stolen.post("/auth/refresh")).error.code, "SESSION_REVOKED");
    assert.equal(stolen.cookies.has("foodbox-rt"), false, "Dead cookies are cleared.");
    assert.equal((await client.request("/auth/me")).status, 401);
    assert.equal((await client.post("/auth/refresh")).status, 401);
    assert.equal((await other.request("/auth/me")).status, 200);
    assert.ok((await eventTypes(user.id)).includes("REFRESH_TOKEN_REUSED"));
  });

  await t.test("simultaneous refreshes produce one new token and keep the session", async () => {
    const user = await api.account("tabs@example.test");
    const client = await api.login(user.email);
    const tabs = Array.from({ length: 5 }, () => browser(base, client.cookies));
    const results = await Promise.all(tabs.map((tab) => tab.post("/auth/refresh")));
    assert.deepEqual(codes(results), [200, ...Array(4).fill("SESSION_ROTATED")]);
    const winner = tabs[results.findIndex(({ status }) => status === 200)];
    assert.equal((await winner.request("/auth/me")).status, 200);
    assert.equal((await winner.post("/auth/refresh")).status, 200);
    assert.equal(await Session.countDocuments({ user: user.id, revokedAt: null }), 1);
  });

  await t.test("expired, revoked, and suspended sessions cannot refresh", async () => {
    for (const [email, change] of [
      ["expired-session@example.test", (user) => Session.collection.updateOne({ user: user._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } })],
      ["revoked-session@example.test", (user) => Session.updateOne({ user: user.id }, { $set: { revokedAt: new Date() } })],
      ["suspended-later@example.test", (user) => User.updateOne({ _id: user.id }, { $set: { status: "SUSPENDED" } })],
    ]) {
      const user = await api.account(email);
      const client = await api.login(email, { remember: true });
      await change(user);
      assert.equal((await client.request("/auth/me")).status, 401, email);
      assert.equal((await client.post("/auth/refresh")).error.code, "AUTH_REQUIRED", email);
      const guestCart = { items: [{ ref: "a", productId: "a".repeat(24), variantId: "NONE", quantity: 1 }] };
      assert.equal((await client.post("/cart/preview", guestCart)).status, 200, "The guest cart opens again once the dead cookies are gone.");
    }
  });

  await t.test("people see and end only their own devices", async () => {
    const user = await api.account("devices@example.test");
    const stranger = await api.account("stranger@example.test");
    const phone = await api.login(user.email, { agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18) Version/18.0 Safari/604.1" });
    const laptop = await api.login(user.email, { remember: true });
    const outsider = await api.login(stranger.email);
    const { data } = await laptop.request("/auth/sessions");
    assert.equal(data.length, 2);
    const mine = data.find(({ current }) => current), theirs = data.find(({ current }) => !current);
    assert.deepEqual([mine.browser, mine.system, mine.remember], ["Chrome", "Windows", true]);
    assert.deepEqual([theirs.browser, theirs.system], ["Safari", "iPhone"]);
    assert.doesNotMatch(JSON.stringify(data), /digest|token|user/i);

    assert.equal((await outsider.send("DELETE", `/auth/sessions/${theirs.id}`)).error.code, "SESSION_NOT_FOUND");
    assert.equal((await phone.request("/auth/me")).status, 200);
    assert.equal((await laptop.request(`/auth/sessions/${theirs.id}`, { method: "DELETE" })).error.code, "INVALID_CSRF");
    assert.equal((await laptop.send("DELETE", `/auth/sessions/${theirs.id}`)).status, 200);
    assert.equal((await laptop.send("DELETE", `/auth/sessions/${theirs.id}`)).status, 404);
    assert.equal((await laptop.send("DELETE", "/auth/sessions/not-an-id")).status, 422);
    assert.equal((await phone.request("/auth/me")).status, 401);
    assert.equal((await laptop.request("/auth/me")).status, 200);

    const again = await api.login(user.email);
    assert.equal((await laptop.post("/auth/logout")).status, 200);
    assert.equal((await laptop.post("/auth/logout")).status, 200, "Signing out twice is harmless.");
    assert.equal(laptop.cookies.has("foodbox-rt"), false);
    assert.equal((await again.request("/auth/me")).status, 200);
    const third = await api.login(user.email);
    assert.equal((await again.post("/auth/logout-all")).status, 200);
    assert.equal((await third.request("/auth/me")).status, 401);
    assert.equal((await outsider.request("/auth/me")).status, 200);
  });

  await t.test("password reset is generic, single-use, and signs out every device", async () => {
    const user = await api.account("reset@example.test");
    const device = await api.login(user.email);
    const guest = browser(base);
    const known = await guest.post("/auth/forgot-password", { email: user.email });
    const unknown = await guest.post("/auth/forgot-password", { email: "nobody@example.test" });
    assert.deepEqual([known.status, known.data], [unknown.status, unknown.data]);
    assert.equal((await device.request("/auth/me")).status, 200, "Asking for a reset changes nothing.");
    const token = await api.linkToken(user.email, resetSubject);
    assert.equal((await guest.post("/auth/verify-email", { token, password: newPassword })).error.code, "INVALID_LINK", "A reset link cannot verify an email.");
    const attempts = await Promise.all(Array.from({ length: 4 }, () => browser(base).post("/auth/reset-password", { token, password: newPassword })));
    assert.equal(attempts.filter(({ status }) => status === 200).length, 1);
    assert.equal((await guest.post("/auth/reset-password", { token, password })).error.code, "INVALID_LINK");
    assert.equal((await device.request("/auth/me")).status, 401);
    assert.equal((await device.post("/auth/refresh")).status, 401);
    assert.ok(!attempts.some(({ headers }) => headers.getSetCookie().some((cookie) => cookie.includes("-rt="))), "A reset does not sign in.");
    await api.mail(user.email, /password was changed/);
    assert.equal((await guest.post("/auth/login", { email: user.email, password })).status, 401);
    await api.login(user.email, { secret: newPassword });

    await api.skipCooldown();
    await guest.post("/auth/forgot-password", { email: user.email });
    const late = await api.linkToken(user.email, resetSubject);
    await AuthToken.updateOne({ digest: tokenDigest(late) }, { $set: { expiresAt: new Date(0) } });
    assert.equal((await guest.post("/auth/reset-password", { token: late, password })).error.code, "INVALID_LINK");
    await User.updateOne({ _id: user.id }, { $set: { status: "SUSPENDED" } });
    await AuthToken.updateOne({ digest: tokenDigest(late) }, { $set: { expiresAt: new Date(Date.now() + 60_000) } });
    assert.equal((await guest.post("/auth/reset-password", { token: late, password })).error.code, "INVALID_LINK");
    assert.equal((await User.findById(user.id)).status, "SUSPENDED");
  });

  await t.test("password change checks the current password and signs out every device", async () => {
    const user = await api.account("change@example.test");
    const here = await api.login(user.email), there = await api.login(user.email);
    assert.equal((await browser(base).post("/auth/change-password", { currentPassword: password, password: newPassword })).error.code, "AUTH_REQUIRED");
    assert.equal((await here.post("/auth/change-password", { currentPassword: "wrong", password: newPassword })).error.code, "INVALID_CREDENTIALS");
    assert.equal((await here.post("/auth/change-password", { currentPassword: password, password })).status, 422);
    assert.equal((await here.post("/auth/change-password", { currentPassword: password, password: newPassword })).status, 200);
    for (const client of [here, there]) assert.equal((await client.request("/auth/me")).status, 401);
    await api.mail(user.email, /password was changed/);
    await api.login(user.email, { secret: newPassword });
  });

  await t.test("profile edits accept a name and phone only", async () => {
    const user = await api.account("profile@example.test");
    const client = await api.login(user.email);
    const saved = await client.send("PATCH", "/users/me", { name: "  New Name ", phone: "+919000000001" });
    assert.deepEqual([saved.data.user.name, saved.data.user.phone], ["New Name", "+919000000001"]);
    assert.equal((await client.send("PATCH", "/users/me", { phone: null })).data.user.phone, null);
    for (const change of [{}, { role: "ADMIN" }, { email: "x@example.test" }, { status: "ACTIVE" }, { emailVerifiedAt: null }, { passwordHash: "x" }, { googleId: "x" }, { sessionVersion: 9 }]) {
      assert.equal((await client.send("PATCH", "/users/me", change)).status, 422, JSON.stringify(change));
    }
    assert.equal((await client.request("/users/me", { method: "PATCH", body: { name: "No token" } })).error.code, "INVALID_CSRF");
    assert.equal((await browser(base).send("PATCH", "/users/me", { name: "Nobody" })).status, 401);
    assert.equal((await User.findById(user.id)).role, "CUSTOMER");
  });

  await t.test("CSRF protection covers every change, including sign-in", async () => {
    const user = await api.account("csrf@example.test");
    const client = await api.login(user.email);
    const { csrfToken } = (await client.request("/auth/csrf")).data;
    const attempt = (path, headers) => client.request(path, { method: "POST", body: { email: user.email, password }, headers });
    for (const path of ["/auth/login", "/auth/register", "/auth/refresh", "/auth/logout", "/auth/logout-all", "/auth/forgot-password", "/auth/reset-password", "/auth/verify-email", "/auth/change-password", "/auth/google/link"]) {
      assert.equal((await attempt(path, {})).error.code, "INVALID_CSRF", path);
    }
    assert.equal((await attempt("/auth/logout", { "X-CSRF-Token": csrfToken, Origin: "https://evil.example.test" })).error.code, "ORIGIN_FORBIDDEN");
    const elsewhere = browser(base);
    const foreign = (await elsewhere.request("/auth/csrf")).data.csrfToken;
    assert.equal((await attempt("/auth/logout", { "X-CSRF-Token": foreign })).error.code, "INVALID_CSRF", "A token from another browser fails.");
    assert.equal((await client.request("/auth/me")).status, 200);
  });

  await t.test("limits stop guessing without locking the owner out from elsewhere", async () => {
    const limited = parseEnv({ ...api.settings, TRUST_PROXY_HOPS: "1" });
    const strict = await api.listen(limited, { limitScale: 1 });
    const user = await api.account("target@example.test");
    const from = (address) => {
      const client = browser(strict);
      return async (path, body) => {
        const { data } = await client.request("/auth/csrf");
        return client.request(path, { method: "POST", body, headers: { "X-CSRF-Token": data.csrfToken, "X-Forwarded-For": address } });
      };
    };
    const attacker = from("203.0.113.5"), owner = from("198.51.100.7");
    for (let count = 0; count < 10; count += 1) assert.equal((await attacker("/auth/login", { email: user.email, password: "wrong" })).status, 401);
    const blocked = await attacker("/auth/login", { email: user.email, password });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
    assert.equal((await owner("/auth/login", { email: user.email, password })).status, 200);

    const mails = from("192.0.2.9");
    const replies = [];
    for (let count = 0; count < 7; count += 1) replies.push((await mails("/auth/forgot-password", { email: "flood@example.test" })).status);
    assert.deepEqual(replies, [202, 202, 202, 202, 202, 202, 429]);
  });

  await t.test("security events keep useful facts and no private values", async () => {
    const events = await SecurityEvent.find().lean();
    assert.ok(events.length > 30);
    const text = JSON.stringify(events);
    assert.doesNotMatch(text, /@example|\$argon2|127\.0\.0\.1|"password":|correct horse/);
    assert.ok(events.every(({ requestId, source, expiresAt, createdAt }) => requestId && source && Math.round((expiresAt - createdAt) / 86_400_000) === 90));
  });

  await t.test("a mail failure never damages an account, and accounts work without mail settings", async () => {
    const failing = await api.listen(config, { sendMail: async () => { throw Object.assign(new Error("refused"), { responseCode: 550 }); } });
    const guest = browser(failing);
    assert.equal((await guest.post("/auth/register", { name: "No Mail", email: "nomail@example.test", password })).status, 202);
    assert.equal((await User.findOne({ email: "nomail@example.test" })).status, "PENDING_VERIFICATION");
    const silent = browser(await api.listen(config, { sendMail: undefined }));
    assert.equal((await silent.request("/auth/options")).data.email, false);
    assert.equal((await silent.post("/auth/register", { name: "No Mail", email: "other@example.test", password })).error.code, "EMAIL_UNAVAILABLE");
    assert.equal((await silent.request("/auth/me", { headers: { Origin: origin } })).status, 401);
  });
});
