import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import AccountForm, { AccountPanel } from "@/components/auth/AccountForm";
import GoogleSignIn from "@/components/auth/GoogleSignIn";
import { useAuth } from "@/context/auth-context";
import { normalizePhone } from "@/lib/address-validation";
import { authClient } from "@/lib/auth-client";
import { confirmPassword, emailField, nameField, newPassword, phoneField } from "@/lib/auth-fields";

const signIn = [{ to: "/login", label: "Back to sign in" }];
const withPhone = ({ phone, ...values }) => ({ ...values, ...(phone && { phone: normalizePhone(phone) }) });

export function RegisterPage() {
  return (
    <AccountPanel title="Create Account" description="Join FOODBOX and start cooking fresh meals.">
      <GoogleSignIn label="Sign up with Google" />
      <AccountForm
        fields={[nameField, emailField, phoneField, { ...newPassword, label: "Password" }, confirmPassword]}
        submitLabel="Create account" onSubmit={authClient.register} prepare={withPhone}
        links={[...signIn, { to: "/resend-verification", label: "Resend verification" }]}
      />
    </AccountPanel>
  );
}

export function ForgotPasswordPage() {
  return (
    <AccountPanel title="Forgot Password" description="Enter your email address to request a password reset link.">
      <AccountForm fields={[emailField]} submitLabel="Send reset link" onSubmit={authClient.forgotPassword} links={signIn} />
    </AccountPanel>
  );
}

export function ResendVerificationPage() {
  return (
    <AccountPanel title="Resend Verification" description="Enter your email address to request another verification link.">
      <AccountForm fields={[emailField]} submitLabel="Send verification link" onSubmit={authClient.resendVerification} links={signIn} />
    </AccountPanel>
  );
}

// Reads the token once and removes it from the address bar, so it is not kept in the browser history.
function useLinkToken() {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get("token"));
  useEffect(() => {
    if (location.hash) navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  }, [location.hash, location.pathname, location.search, navigate]);
  return /^[A-Za-z0-9_-]{43}$/.test(token ?? "") ? token : null;
}

function UnusableLink({ message, request }) {
  return (
    <div className="space-y-4 text-center text-sm">
      <p role="alert">{message}</p>
      <Link to={request} className="btn-secondary">Request another link</Link>
    </div>
  );
}

export function VerifyEmailPage() {
  const token = useLinkToken();
  const navigate = useNavigate();
  const [needsPassword, setNeedsPassword] = useState(false);
  const request = "/resend-verification";

  async function submit({ password }) {
    try {
      const result = await authClient.verifyEmail({ token, password });
      navigate("/login", { replace: true, state: { notice: result.message } });
      return undefined;
    } catch (error) {
      if (error.code !== "PASSWORD_REQUIRED") throw error;
      setNeedsPassword(true);
      return undefined;
    }
  }

  return (
    <AccountPanel
      title="Verify Your Email"
      description={needsPassword ? "This is not the browser you signed up with. Choose the password for your account to finish." : "Confirm this email address to open your account."}
    >
      {token ? (
        <AccountForm
          key={needsPassword ? "password" : "confirm"}
          fields={needsPassword ? [newPassword, confirmPassword] : []}
          submitLabel="Verify email" onSubmit={submit} links={[...signIn, { to: request, label: "Request another link" }]}
        />
      ) : <UnusableLink message="This email link is incomplete. Request another link to continue." request={request} />}
    </AccountPanel>
  );
}

export function ResetPasswordPage() {
  const token = useLinkToken();
  const navigate = useNavigate();
  const { restore } = useAuth();
  const request = "/forgot-password";

  async function submit({ password }) {
    const result = await authClient.resetPassword({ token, password });
    void restore();
    navigate("/login", { replace: true, state: { notice: result.message } });
  }

  return (
    <AccountPanel title="Reset Your Password" description="Choose a new password for your account.">
      {token ? (
        <AccountForm
          fields={[newPassword, confirmPassword]} submitLabel="Reset password" onSubmit={submit}
          links={[...signIn, { to: request, label: "Request another link" }]}
        />
      ) : <UnusableLink message="This email link is incomplete. Request another link to continue." request={request} />}
    </AccountPanel>
  );
}
