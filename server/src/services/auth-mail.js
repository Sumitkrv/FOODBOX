import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import nodemailer from "nodemailer";

const previewFolder = fileURLToPath(new URL("../../.mail/", import.meta.url));
const escape = (value) => value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

function smtpSender({ host, port, secure, user, password, from }, production) {
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure && (production || Boolean(user)),
    tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
    auth: user ? { user, pass: password } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    maxRecipients: 1,
  });
  return ({ to, subject, text, html }) => transport.sendMail({ from, to: { address: to }, subject, text, html });
}

// Saves each message as a page to open in a browser. For local development only: nothing is sent.
function previewSender(folder, logger) {
  return async ({ to, subject, text, html }) => {
    await mkdir(folder, { recursive: true });
    const file = join(folder, `${new Date().toISOString().replace(/[:.]/g, "-")}-${subject.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.html`);
    await writeFile(file, `<!-- Preview for ${escape(to).replaceAll("--", "")} -->\n${html ?? `<pre>${escape(text)}</pre>`}`);
    logger?.info({ file }, "Email preview saved. No email was sent");
  };
}

export function createAuthMailer(config, { logger, folder = previewFolder } = {}) {
  if (config.emailMode === "smtp") return smtpSender(config.smtp, config.environment === "production");
  if (config.emailMode === "preview") return previewSender(folder, logger);
  return undefined;
}

function layout({ heading, paragraphs, action }) {
  const button = action && `<p style="margin:28px 0"><a href="${escape(action.url)}" style="display:inline-block;padding:14px 28px;border-radius:12px;background:#111827;color:#ffffff;font-weight:700;text-decoration:none">${escape(action.label)}</a></p>
<p style="margin:0 0 16px;font-size:13px;color:#4b5563">If the button does not work, copy this address into your browser:<br><a href="${escape(action.url)}" style="color:#111827;word-break:break-all">${escape(action.url)}</a></p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(heading)}</title></head>
<body style="margin:0;padding:24px 12px;background:#FAFAF8;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:20px">
<tr><td style="padding:28px 28px 0;font-size:24px;font-weight:800;color:#111827">FOOD<span style="color:#FF6B35">BOX</span></td></tr>
<tr><td style="padding:20px 28px 28px;font-size:16px;line-height:1.6">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escape(heading)}</h1>
${paragraphs.map((paragraph) => `<p style="margin:0 0 16px">${escape(paragraph)}</p>`).join("\n")}
${button ?? ""}</td></tr></table>
</td></tr></table></body></html>`;
}

const time = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

export const accountMessages = {
  verify_email: ({ url }) => ({
    subject: "Verify your FOODBOX email", heading: "Verify your email",
    paragraphs: ["Confirm this address to finish creating your FOODBOX account. The link works once and expires in 24 hours.", "If you did not create an account, ignore this email. The account stays closed."],
    action: { label: "Verify email", url },
  }),
  reset_password: ({ url, minutes }) => ({
    subject: "Reset your FOODBOX password", heading: "Reset your password",
    paragraphs: [`Use this link to choose a new password. It works once and expires in ${minutes} minutes.`, "If you did not ask for this, ignore this email. Your password has not changed."],
    action: { label: "Choose a new password", url },
  }),
  password_changed: ({ appOrigin }) => ({
    subject: "Your FOODBOX password was changed", heading: "Your password was changed",
    paragraphs: [`Your password was changed on ${time.format(new Date())} (India time), and every device was signed out.`, "If this was not you, reset your password now."],
    action: { label: "Reset password", url: `${appOrigin}/forgot-password` },
  }),
  account_exists: ({ appOrigin }) => ({
    subject: "You already have a FOODBOX account", heading: "You already have an account",
    paragraphs: ["Someone tried to create a FOODBOX account with this email address. Nothing has changed.", "If this was you, sign in, or reset your password if you have forgotten it."],
    action: { label: "Sign in", url: `${appOrigin}/login` },
  }),
  google_linked: ({ appOrigin }) => ({
    subject: "Google sign-in was added to your FOODBOX account", heading: "Google sign-in was added",
    paragraphs: ["You can now sign in to FOODBOX with your Google account.", "If this was not you, reset your password now. That signs out every device."],
    action: { label: "Reset password", url: `${appOrigin}/forgot-password` },
  }),
  email_change_verify: ({ url, minutes }) => ({
    subject: "Confirm your new FOODBOX email", heading: "Confirm your new email address",
    paragraphs: [`Use this link to move your FOODBOX login email to this address. It works once and expires in ${minutes} minutes.`, "If you did not request this change, ignore this email. Your existing login email will stay unchanged."],
    action: { label: "Confirm new email", url },
  }),
  email_change_notice: ({ appOrigin, newEmail }) => ({
    subject: "An email change was requested for your FOODBOX account", heading: "Email change requested",
    paragraphs: [`Someone requested to change your FOODBOX login email to ${newEmail} on ${time.format(new Date())} (India time).`, "Nothing changes until the new address is verified. If this was not you, sign in and review your account security immediately."],
    action: { label: "Open Account Security", url: `${appOrigin}/account/security` },
  }),
};

export function renderMessage(kind, values) {
  const { subject, ...content } = accountMessages[kind](values);
  const text = [content.heading, ...content.paragraphs, content.action && `${content.action.label}: ${content.action.url}`].filter(Boolean).join("\n\n");
  return { subject, text, html: layout(content) };
}

// Sends in the background so that a reply never reveals whether an email was due. Temporary failures
// are tried again while the process runs. After that, the person can ask for a new link.
export function accountMailer(sendMail, { appOrigin, logger, retryDelays = [2000, 15_000] }) {
  async function deliver(kind, message, attempt = 0) {
    try {
      await sendMail(message);
    } catch (error) {
      const permanent = error.code === "EAUTH" || error.responseCode >= 500;
      const willRetry = !permanent && attempt < retryDelays.length;
      logger[willRetry ? "warn" : "error"]({
        purpose: kind, errorType: error.name, code: error.code,
        ...(error.responseCode && { responseCode: error.responseCode }), attempt: attempt + 1,
      }, willRetry ? "Account email will be retried" : "Account email delivery failed");
      if (willRetry) setTimeout(deliver, retryDelays[attempt], kind, message, attempt + 1).unref();
    }
  }
  return {
    available: Boolean(sendMail),
    send(kind, to, values = {}) {
      if (sendMail) setImmediate(deliver, kind, { to, ...renderMessage(kind, { appOrigin, ...values }) });
    },
  };
}
