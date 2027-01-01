import assert from "node:assert/strict";
import { test } from "node:test";
import { Types } from "mongoose";
import { parseEnv } from "../src/config/env.js";
import {
  AccountClosureRequest, CommunicationConsent, DataExportRequest, EmailChangeRequest, RecentReauth, UserPreferences,
} from "../src/models/index.js";
import {
  closureRequest, communicationUpdate, emailChangeConfirm, emailChangeRequest, paymentsQuery, preferencesUpdate, reauthenticate,
} from "../src/validators/account.js";
import { googleStart } from "../src/validators/auth.js";
import { userProfile } from "../src/services/auth-accounts.js";

const oid = () => new Types.ObjectId();

test("account environment settings default safely to off with bounded lifetimes", () => {
  const defaults = parseEnv({});
  assert.deepEqual(defaults.account, {
    reauthTtlSeconds: 300,
    dataExportEnabled: false,
    exportTtlMinutes: 60,
    closureEnabled: false,
  });
  assert.throws(() => parseEnv({ ACCOUNT_REAUTH_TTL_SECONDS: "10" }), /ACCOUNT_REAUTH_TTL_SECONDS/);
  assert.throws(() => parseEnv({ ACCOUNT_EXPORT_TTL_MINUTES: "5" }), /ACCOUNT_EXPORT_TTL_MINUTES/);
  const enabled = parseEnv({
    ACCOUNT_REAUTH_TTL_SECONDS: "180",
    ACCOUNT_DATA_EXPORT_ENABLED: "true",
    ACCOUNT_EXPORT_TTL_MINUTES: "30",
    ACCOUNT_CLOSURE_ENABLED: "true",
  });
  assert.equal(enabled.account.dataExportEnabled, true);
  assert.equal(enabled.account.closureEnabled, true);
});

test("account validators enforce strict allowlists, enums, and explicit closure confirmation", () => {
  // Preferences reject unknown fields and invalid enums.
  assert.equal(preferencesUpdate.safeParse({ version: 0, dietTypes: ["vegetarian"], cuisines: ["north-indian"] }).success, true);
  assert.equal(preferencesUpdate.safeParse({ version: 0, dietTypes: ["keto-medical"] }).success, false);
  assert.equal(preferencesUpdate.safeParse({ version: 0, role: "ADMIN" }).success, false);

  // Communication updates require at least one field and reject mass assignment.
  assert.equal(communicationUpdate.safeParse({ version: 0 }).success, false);
  assert.equal(communicationUpdate.safeParse({ version: 0, marketingEmail: false }).success, true);
  assert.equal(communicationUpdate.safeParse({ version: 0, promotionalEmail: true, emailVerified: true }).success, false);

  // Reauth, email change, payments, and closure.
  assert.equal(reauthenticate.safeParse({ password: "secret" }).success, true);
  assert.equal(reauthenticate.safeParse({ password: "" }).success, false);
  assert.equal(emailChangeRequest.safeParse({ newEmail: "User@Example.COM" }).data.newEmail, "user@example.com");
  assert.equal(emailChangeConfirm.safeParse({ token: "a".repeat(43) }).success, true);
  assert.equal(emailChangeConfirm.safeParse({ token: "short" }).success, false);
  assert.equal(paymentsQuery.safeParse({ from: "2027-01-10", to: "2027-01-05" }).success, false);
  assert.equal(closureRequest.safeParse({ confirm: false }).success, false);
  assert.equal(closureRequest.safeParse({ confirm: true, reason: "Moving abroad" }).success, true);

  // Google return path allows /account/* and blocks external URLs.
  assert.equal(googleStart.safeParse({ next: "/account/security" }).data.next, "/account/security");
  assert.equal(googleStart.safeParse({ next: "https://evil.example" }).data.next, undefined);
});

test("Phase 12 models default marketing consent off and hide sensitive fields from serialization", async () => {
  const consent = new CommunicationConsent({ user: oid() });
  await consent.validate();
  assert.equal(consent.marketingEmail, false);
  assert.equal(consent.promotionalEmail, false);
  assert.equal(consent.subscriptionReminders, false);

  const prefs = new UserPreferences({ user: oid(), dietTypes: ["vegetarian"], preferredServings: 2 });
  await prefs.validate();

  assert.equal(EmailChangeRequest.schema.path("tokenDigest").options.select, false);
  assert.equal(DataExportRequest.schema.path("payload").options.select, false);
  assert.ok(RecentReauth.schema.indexes().find(([keys]) => keys.expiresAt === 1)[1].expireAfterSeconds === 0);
  assert.ok(DataExportRequest.schema.indexes().find(([keys]) => keys.expiresAt === 1)[1].expireAfterSeconds === 0);
  assert.ok(EmailChangeRequest.schema.indexes().find(([keys]) => keys.expiresAt === 1)[1].expireAfterSeconds === 0);

  const closure = new AccountClosureRequest({ user: oid(), status: "BLOCKED", blockers: ["ACTIVE_ORDERS"], confirmedAt: new Date() });
  await closure.validate();

  const safeProfile = userProfile({
    id: String(oid()), name: "Test", email: "a@b.test", phone: "+919000000000", passwordChangedAt: new Date(),
    emailVerifiedAt: new Date(), role: "CUSTOMER", createdAt: new Date(), passwordHash: "secret",
  });
  assert.equal("passwordHash" in safeProfile, false);
  assert.equal(safeProfile.phoneVerified, false);
  assert.ok(safeProfile.createdAt);
});
