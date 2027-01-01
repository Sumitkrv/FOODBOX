import { useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import SessionList from "@/components/account/SessionList";
import AccountForm, { AccountPanel } from "@/components/auth/AccountForm";
import { GoogleMark } from "@/components/auth/GoogleSignIn";
import { useAuth } from "@/context/auth-context";
import { normalizePhone } from "@/lib/address-validation";
import { authClient } from "@/lib/auth-client";
import { confirmPassword, currentPassword, nameField, newPassword, phoneField } from "@/lib/auth-fields";
import { googleButtonStyle, googleMessages, useSignInOptions } from "@/lib/google-sign-in";

function Section({ title, children }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-gray-200 py-6 first:border-0 first:pt-0 last:pb-0 dark:border-gray-700">
      <h2 id={id} className="mb-4 text-lg font-bold text-gray-900 dark:text-white">{title}</h2>
      {children}
    </section>
  );
}

// Runs one button action and shows its result. The page keeps working if it fails.
function ActionButton({ action, label, pendingLabel, className = "btn-secondary w-full disabled:opacity-60", children }) {
  const [state, setState] = useState({});
  async function run() {
    setState({ pending: true });
    try {
      const result = await action();
      setState({ notice: result?.message });
    } catch (error) {
      setState({ error: error.message });
    }
  }
  return (
    <>
      <button type="button" onClick={run} disabled={state.pending} className={className}>{children}{state.pending ? pendingLabel : label}</button>
      {state.error && <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{state.error}</p>}
      {state.notice && <p role="status" className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">{state.notice}</p>}
    </>
  );
}

export default function AccountSecurityPage() {
  const { user, changePassword, logoutAll, updateProfile } = useAuth();
  const { google } = useSignInOptions();
  const [params] = useSearchParams();
  const googleResult = params.get("google");
  const hasPassword = user.signInMethods.includes("password");
  const hasGoogle = user.signInMethods.includes("google");

  async function linkGoogle() {
    const { url } = await authClient.linkGoogle();
    window.location.assign(url);
    return new Promise(() => {}); // Keep the button busy until Google's page opens.
  }

  return (
    <AccountPanel wide title="Account Security" description="Manage your details, password, and signed-in devices.">
      <Section title="Your details">
        <AccountForm
          fields={[nameField, phoneField]} initialValues={{ name: user.name, phone: user.phone ?? "" }} submitLabel="Save details"
          prepare={({ name, phone }) => ({ name, phone: phone ? normalizePhone(phone) : null })}
          onSubmit={async (changes) => { await updateProfile(changes); return { message: "Your details were saved." }; }}
        />
        <p className="mt-3 text-sm text-gray-600 dark:text-gray-300">Email: <span className="break-all font-semibold">{user.email}</span>. It cannot be changed yet.</p>
      </Section>

      <Section title="Password">
        {hasPassword ? (
          <AccountForm fields={[currentPassword, newPassword, confirmPassword]} submitLabel="Change password" onSubmit={changePassword} />
        ) : (
          <>
            <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">You sign in with Google and have no password. We can email you a link to set one.</p>
            <ActionButton action={() => authClient.forgotPassword({ email: user.email })} label="Email me a password link" pendingLabel="Sending…" />
          </>
        )}
      </Section>

      {(google || hasGoogle) && user.role === "CUSTOMER" && (
        <Section title="Google sign-in">
          {googleResult && googleResult !== "linked" && <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">{googleMessages[googleResult] ?? googleMessages.failed}</p>}
          {hasGoogle
            ? <p role="status" className="text-sm text-gray-700 dark:text-gray-200">Your Google account is linked. You can use it to sign in.</p>
            : <ActionButton action={linkGoogle} label="Link a Google account" pendingLabel="Opening Google…" className={googleButtonStyle}><GoogleMark /></ActionButton>}
        </Section>
      )}

      <Section title="Signed-in devices">
        <SessionList />
        <div className="mt-4">
          <p className="mb-3 text-sm text-gray-600 dark:text-gray-300">End every signed-in session, including this one.</p>
          <ActionButton action={logoutAll} label="Sign out on all devices" pendingLabel="Signing out…" />
        </div>
      </Section>
      <p className="mt-6 text-center text-sm font-semibold"><Link to="/dashboard" className="text-brand-green hover:underline dark:text-gray-200">Back to dashboard</Link></p>
    </AccountPanel>
  );
}
