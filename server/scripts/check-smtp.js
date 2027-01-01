// Safe SMTP connectivity & STARTTLS smoke test (never prints credentials, never touches MongoDB).
// Usage:
//   npm --prefix server run smtp:check
//   npm --prefix server run smtp:check -- --to you@example.com --send
import { parseArgs } from "node:util";
import nodemailer from "nodemailer";
import { loadConfig } from "../src/config/env.js";

try {
  const { values } = parseArgs({ options: { to: { type: "string" }, send: { type: "boolean" } } });
  const config = loadConfig();
  if (config.emailMode !== "smtp" || !config.smtp?.host) {
    throw new Error("Set AUTH_EMAIL_MODE=smtp, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and MAIL_FROM first.");
  }
  const { host, port, secure, user, password, from } = config.smtp;
  const requireTLS = !secure && (config.environment === "production" || Boolean(user));
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS,
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    auth: user ? { user, pass: password } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    maxRecipients: 1,
  });

  console.log(`Checking SMTP ${host}:${port} (secure=${secure}, requireTLS=${requireTLS}, from=${from})...`);
  await transport.verify();
  console.log("SMTP handshake and authentication succeeded.");

  if (values.send) {
    if (!values.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.to)) {
      throw new Error("Pass a valid test recipient with --to you@example.com --send.");
    }
    const info = await transport.sendMail({
      from,
      to: { address: values.to },
      subject: "FOODBOX SMTP smoke test",
      text: "This is a one-time SMTP verification message from FOODBOX staging setup. No account was changed.",
    });
    console.log(`SMTP accepted message (accepted=${info.accepted.length}, rejected=${info.rejected.length}).`);
  } else {
    console.log("Handshake only. Add --to you@example.com --send to deliver one test email.");
  }
} catch (error) {
  const code = error.responseCode ?? error.code ?? error.name;
  console.error(`SMTP check failed (${code}): ${error.name === "Error" ? error.message : "Verify SMTP host, port, STARTTLS, sender verification, and credentials."}`);
  process.exitCode = 1;
}
