import { z } from "zod";

const passwordLimit = 128;
export const email = z.string().trim().max(254).toLowerCase().pipe(z.email());
// Counted in characters, not UTF-16 units, so that emoji and rare scripts count as people expect.
export const password = z.string().max(passwordLimit * 2, `Use at most ${passwordLimit} characters.`)
  .refine((value) => [...value].length >= 8, "Use at least 8 characters. A few unrelated words work well.")
  .refine((value) => [...value].length <= passwordLimit, `Use at most ${passwordLimit} characters.`);
// Older accounts can have shorter passwords, so sign-in only limits the size.
const existingPassword = z.string().min(1, "Enter your password.").max(passwordLimit * 2, "The password is too long.");
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid link token.");
export const accountName = z.string().trim().min(1, "Enter your name.").max(100);
const phone = z.string().regex(/^\+[1-9]\d{7,14}$/, "Enter the phone number with its country code, for example +919000000000.");
export const register = z.strictObject({ name: accountName, email, phone: phone.optional(), password });
export const login = z.strictObject({ email, password: existingPassword, remember: z.boolean().default(false) });
export const emailRequest = z.strictObject({ email });
export const emailVerification = z.strictObject({ token, password: password.optional() });
export const passwordReset = z.strictObject({ token, password });
export const passwordChange = z.strictObject({ currentPassword: existingPassword, password })
  .refine(({ currentPassword, password: next }) => currentPassword !== next, {
    path: ["password"], message: "Choose a different password.",
  });
export const profileUpdate = z.strictObject({ name: accountName.optional(), phone: phone.nullable().optional() })
  .refine((changes) => Object.keys(changes).length > 0, "Send at least one field to change.");
export const sessionParams = z.strictObject({ sessionId: z.string().regex(/^[a-f0-9]{24}$/, "Expected a session ID.") });

// Pages that a sign-in may return to. Anything else, including other websites, falls back to the dashboard.
const returnPath = /^\/(?:account|dashboard|checkout|meal-kits|product|track)(?:[/?][^\\\s]*)?$/;
export const googleStart = z.object({ next: z.string().max(300).regex(returnPath).optional().catch(undefined) });
