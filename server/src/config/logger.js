import pino from "pino";

const privateFields = [
  "password", "passwordHash", "currentPassword", "token", "accessToken", "refreshToken", "csrfToken", "secret", "authSecret",
  "authorization", "cookie", '["set-cookie"]', '["x-csrf-token"]', "mongoUri", "uri", "email", "phone", "address", "providerPaymentId", "keySecret", "webhookSecret", "signature", '["x-razorpay-signature"]',
];
const under = (parent) => privateFields.map((field) => field.startsWith("[") ? `${parent}${field}` : `${parent}.${field}`);

// Errors can carry connection strings and record values, so only their type and code are logged.
const safeError = (error) => ({ type: error?.name, code: error?.code });

const readable = {
  write(line) {
    const { level, time, msg, service, ...fields } = JSON.parse(line);
    const details = Object.entries(fields).map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : value}`);
    process.stdout.write(`${new Date(time).toLocaleTimeString("en-GB")} ${pino.levels.labels[level].toUpperCase().padEnd(5)} ${msg} ${details.join(" ")}\n`);
  },
};

export function createLogger({ logLevel, environment }, destination = environment === "development" ? readable : undefined) {
  return pino({
    level: logLevel,
    base: { service: "foodbox-api" },
    redact: { paths: [...privateFields, ...under("*"), ...under("*.*")], censor: "[redacted]" },
    serializers: { err: safeError, error: safeError },
  }, destination);
}
