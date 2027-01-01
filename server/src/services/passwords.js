import { createHash } from "node:crypto";
import { hash as argonHash, parseOptions, verify as argonVerify } from "@node-rs/argon2";
import bcrypt from "bcryptjs";
import { AppError } from "../utils/app-error.js";
import { opaqueToken } from "../utils/auth-crypto.js";

const argon2id = 2;
const isBcrypt = (hash) => /^\$2[aby]\$\d{2}\$/.test(hash);
const isArgon2 = (hash) => hash.startsWith("$argon2id$");
// The same text can be typed with different Unicode sequences on different devices.
const normal = (password) => password.normalize("NFC");

const guessable = [
  "password", "passw0rd", "qwertyuiop", "qwerty", "asdfghjkl", "zxcvbnm", "abcdefghijklmnopqrstuvwxyz", "abcdef", "abc",
  "1234567890", "123456789", "12345678", "1234567", "123456", "12345", "1234", "123", "0987654321", "987654321", "654321",
  "letmein", "welcome", "iloveyou", "admin", "login", "foodbox", "india", "secret", "changeme",
];

function isEasyToGuess(password, { name = "", email = "" }) {
  const personal = [...name.split(/\s+/), email.split("@")[0], email.split("@")[1]?.split(".")[0]].filter((part) => part?.length > 2);
  let rest = password.toLowerCase().replace(/\s/g, "");
  for (const word of [...personal.map((part) => part.toLowerCase()), ...guessable]) rest = rest.replaceAll(word, "");
  return new Set(rest).size < 5;
}

export function createPasswords(config, { fetch: request = fetch, logger } = {}) {
  const options = { algorithm: argon2id, memoryCost: config.argon2.memoryKib, timeCost: config.argon2.passes, parallelism: 1 };
  let placeholder;

  const hash = (password) => argonHash(normal(password), options);

  // Sends only the first 5 characters of a SHA-1 digest, so the service never learns the password.
  async function isBreached(password) {
    if (!config.passwordBreachCheck) return false;
    const digest = createHash("sha1").update(password).digest("hex").toUpperCase();
    try {
      const response = await request(`https://api.pwnedpasswords.com/range/${digest.slice(0, 5)}`, {
        headers: { "Add-Padding": "true" }, signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) throw new Error("Unexpected reply");
      return (await response.text()).split("\n").some((line) => {
        const [suffix, count] = line.trim().split(":");
        return suffix === digest.slice(5) && Number(count) > 0;
      });
    } catch (error) {
      logger?.warn({ errorType: error.name }, "The breached password check was unavailable and was skipped");
      return false;
    }
  }

  return {
    hash,
    async assertAcceptable(password, person = {}) {
      if (isEasyToGuess(password, person)) {
        throw new AppError(422, "WEAK_PASSWORD", "This password is too easy to guess. Try a few unrelated words.");
      }
      if (await isBreached(password)) {
        throw new AppError(422, "WEAK_PASSWORD", "This password has appeared in a data breach. Choose a different one.");
      }
    },
    // Does the same work for accounts that do not exist or have no password.
    async verify(stored, password) {
      placeholder ??= hash(opaqueToken());
      if (stored && isBcrypt(stored)) {
        // bcrypt ignores everything after 72 bytes, so a longer password can never be the original one.
        const correct = await bcrypt.compare(password, stored) && Buffer.byteLength(password) <= 72;
        return { correct, outdated: true };
      }
      const known = Boolean(stored && isArgon2(stored));
      const matches = await argonVerify(known ? stored : await placeholder, normal(password));
      if (!known) return { correct: false, outdated: false };
      const used = parseOptions(stored);
      return { correct: matches, outdated: used.memoryCost < options.memoryCost || used.timeCost < options.timeCost };
    },
  };
}
