import { useEffect, useState } from "react";
import { apiBaseUrl } from "./api-client";
import { authClient } from "./auth-client";

/** Which sign-in options the API has settings for. Stays empty while loading and when the API is unreachable. */
export function useSignInOptions() {
  const [options, setOptions] = useState({});
  useEffect(() => {
    let active = true;
    authClient.options().then((found) => { if (active) setOptions(found); }, () => {});
    return () => { active = false; };
  }, []);
  return options;
}

export const googleMessages = {
  account_exists: "This email already has a FOODBOX account. Sign in with your password, then add Google under Account security.",
  email_unverified: "Google has not verified that email address, so it cannot be used here.",
  already_linked: "That Google account is already linked to another FOODBOX account.",
  unavailable: "Google sign-in is unavailable right now. Use your email and password.",
  failed: "Google sign-in was not completed. Try again.",
};

export const googleButtonStyle = "flex w-full items-center justify-center gap-3 rounded-xl border border-gray-300 bg-white px-4 py-3 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-60";

/** A normal page address, because the browser itself has to go to Google. The API checks `next` again. */
export const googleSignInUrl = (next) => `${apiBaseUrl}/auth/google${next ? `?next=${encodeURIComponent(next)}` : ""}`;
