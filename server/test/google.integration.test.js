import assert from "node:assert/strict";
import { test } from "node:test";
import { createGoogleIdentity } from "../src/services/google-identity.js";
import { browser, needsMongo, origin, startApi } from "../test-support/api.js";
import { googleClient, startFakeGoogle } from "../test-support/fake-google.js";

test("Google sign-in against a local provider that follows the same protocol", needsMongo, async (t) => {
  const provider = await startFakeGoogle();
  t.after(provider.close);
  const env = { GOOGLE_CLIENT_ID: googleClient.clientId, GOOGLE_CLIENT_SECRET: googleClient.clientSecret };
  const dependencies = {};
  const api = await startApi(t, "google", { env, dependencies });
  const { models } = api;
  const base = await api.listen(api.config, { google: createGoogleIdentity(api.config, { issuer: provider.issuer, insecure: true }) });

  // Follows the redirects a browser would follow, and returns the final page of the website.
  async function visitGoogle(client, start, edit = (url) => url) {
    const authorize = await fetch(start, { redirect: "manual" });
    const back = edit(new URL(authorize.headers.get("location")));
    assert.equal(back.origin + back.pathname, `${origin}/api/v1/auth/google/callback`);
    const result = await client.request(`/auth/google/callback${back.search}`, { redirect: "manual" });
    assert.equal(result.status, 303);
    return result.headers.get("location").replace(origin, "");
  }
  async function signIn(client, { next, edit } = {}) {
    const start = await client.request(`/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`, { redirect: "manual" });
    assert.equal(start.status, 303);
    return visitGoogle(client, start.headers.get("location"), edit);
  }

  await t.test("creates a customer once, keyed by Google's account ID", async () => {
    provider.use({ sub: "g-1", email: "Person@Example.test", name: "Google Person", picture: "https://images.example.test/p.png" });
    const client = browser(base);
    assert.equal(await signIn(client, { next: "/checkout" }), "/checkout");
    const { user } = (await client.request("/auth/me")).data;
    assert.deepEqual([user.email, user.role, user.signInMethods, user.emailVerified], ["person@example.test", "CUSTOMER", ["google"], true]);
    assert.equal(client.cookies.has("foodbox-google"), false);
    assert.equal((await client.request("/auth/sessions")).data[0].method, "google");

    provider.use({ sub: "g-1", email: "renamed@example.test", name: "Changed" });
    assert.equal(await signIn(browser(base)), "/dashboard");
    assert.equal(await models.User.countDocuments({ googleId: "g-1" }), 1);
    assert.equal((await models.User.findOne({ googleId: "g-1" })).email, "person@example.test");
    assert.doesNotMatch(JSON.stringify(await models.User.find().lean()), /access_token|id_token|refresh_token/);

    assert.equal((await client.post("/auth/change-password", { currentPassword: "anything", password: "a long new password here" })).error.code, "PASSWORD_NOT_SET");
    await client.post("/auth/forgot-password", { email: "person@example.test" });
    const token = await api.linkToken("person@example.test", /^Reset your/);
    assert.equal((await client.post("/auth/reset-password", { token, password: "a long new password here" })).status, 200);
    assert.deepEqual((await api.login("person@example.test", { secret: "a long new password here" })).user.signInMethods, ["password", "google"]);
  });

  await t.test("rejects forged, expired, replayed, and unverified identities", async () => {
    const person = { sub: "g-bad", email: "bad@example.test", name: "Bad" };
    for (const [name, changes, expected] of [
      ["nonce", { claims: { nonce: "wrong" } }], ["issuer", { claims: { iss: "https://evil.example.test" } }], ["audience", { claims: { aud: "another-client" } }],
      ["signature", { wrongKey: true }], ["expiry", { expired: true }], ["denied by the person", { deny: true }],
      ["unverified email", { claims: { email_verified: false } }, "email_unverified"], ["missing email", { claims: { email: undefined } }, "email_unverified"],
    ]) {
      provider.use(person, changes);
      const client = browser(base);
      assert.equal(await signIn(client), `/login?google=${expected ?? "failed"}`, name);
      assert.equal((await client.request("/auth/me")).status, 401, name);
    }
    provider.use(person);
    assert.equal(await signIn(browser(base), { edit: (url) => { url.searchParams.set("state", "forged"); return url; } }), "/login?google=failed");
    const client = browser(base);
    const start = await client.request("/auth/google", { redirect: "manual" });
    client.cookies.set("foodbox-google", `${client.cookies.get("foodbox-google").slice(0, -4)}AAAA`);
    assert.equal(await visitGoogle(client, start.headers.get("location")), "/login?google=failed");
    assert.equal((await browser(base).request("/auth/google/callback?code=x&state=y", { redirect: "manual" })).headers.get("location"), `${origin}/login?google=failed`);
    assert.equal(await models.User.countDocuments({ email: "bad@example.test" }), 0);
  });

  await t.test("a matching email never opens or changes an existing account", async () => {
    const admin = await api.account("boss@example.test", { role: "ADMIN" });
    await models.User.create({ name: "Waiting", email: "waiting@example.test", passwordHash: api.passwordHash });
    for (const email of ["boss@example.test", "waiting@example.test"]) {
      provider.use({ sub: `g-${email}`, email, name: "Impostor", role: "ADMIN", hd: "example.test" });
      const client = browser(base);
      assert.equal(await signIn(client), "/login?google=account_exists");
      assert.equal((await client.request("/admin/overview")).status, 401);
    }
    assert.equal((await models.User.findById(admin.id)).googleId, undefined);
    provider.use({ sub: "g-role", email: "climber@example.test", name: "Climber", role: "ADMIN", isAdmin: true });
    const climber = browser(base);
    await signIn(climber);
    assert.equal((await climber.request("/admin/overview")).status, 403);
  });

  await t.test("linking needs a signed-in customer and one free Google account", async () => {
    await api.account("linker@example.test");
    const client = await api.login("linker@example.test");
    const linked = Object.assign(browser(base, client.cookies), {});
    provider.use({ sub: "g-link", email: "different@example.test", name: "Other Name" });
    assert.equal((await browser(base).post("/auth/google/link")).status, 401);
    const { data } = await linked.post("/auth/google/link");
    assert.equal(await visitGoogle(linked, data.url), "/dashboard/security?google=linked");
    await api.mail("linker@example.test", /Google sign-in was added/);
    assert.equal((await linked.post("/auth/google/link")).error.code, "GOOGLE_ALREADY_LINKED");
    const fresh = browser(base);
    assert.equal(await signIn(fresh), "/dashboard");
    assert.equal((await fresh.request("/auth/me")).data.user.email, "linker@example.test");

    await api.account("second@example.test");
    const second = browser(base, (await api.login("second@example.test")).cookies);
    assert.equal(await visitGoogle(second, (await second.post("/auth/google/link")).data.url), "/dashboard/security?google=already_linked");
    const ended = browser(base, (await api.login("second@example.test")).cookies);
    const { url } = (await ended.post("/auth/google/link")).data;
    await models.Session.updateMany({}, { $set: { revokedAt: new Date() } });
    provider.use({ sub: "g-free", email: "free@example.test" });
    assert.equal(await visitGoogle(ended, url), "/dashboard/security?google=failed", "A session that ended meanwhile cannot link.");
  });

  await t.test("return addresses stay inside the website, and closed accounts stay closed", async () => {
    provider.use({ sub: "g-1", email: "person@example.test" });
    for (const next of ["https://evil.example.test", "//evil.example.test", "/\\evil.example.test", "/dashboard\\@evil", "/admin", "/login?next=//evil", "javascript:alert(1)"]) {
      assert.equal(await signIn(browser(base), { next }), "/dashboard", next);
    }
    await models.User.updateOne({ googleId: "g-1" }, { $set: { status: "SUSPENDED" } });
    assert.equal(await signIn(browser(base)), "/login?google=failed");
  });

  await t.test("the option is hidden without settings and fails cleanly when Google is unreachable", async () => {
    const off = browser(await api.listen({ ...api.config, google: undefined }));
    assert.equal((await off.request("/auth/options")).data.google, false);
    assert.equal((await off.request("/auth/google", { redirect: "manual" })).error.code, "GOOGLE_UNAVAILABLE");
    const down = browser(await api.listen(api.config, { google: createGoogleIdentity(api.config, { issuer: "http://127.0.0.1:9", insecure: true }) }));
    assert.equal((await down.request("/auth/google", { redirect: "manual" })).headers.get("location"), `${origin}/login?google=unavailable`);
  });
});
