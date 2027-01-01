import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import AccountForm, { AccountPanel } from "@/components/auth/AccountForm";
import GoogleSignIn from "@/components/auth/GoogleSignIn";
import { useAuth } from "@/context/auth-context";
import { currentPassword, emailField } from "@/lib/auth-fields";
import { googleMessages } from "@/lib/google-sign-in";
import { pageAfterSignIn } from "@/lib/return-path";

const fields = [
  { ...emailField, autoComplete: "username" }, { ...currentPassword, name: "password", label: "Password" },
  { name: "remember", label: "Keep me signed in for 30 days", type: "checkbox" },
];
const links = [
  { to: "/register", label: "Create an account" },
  { to: "/forgot-password", label: "Forgot password?" },
  { to: "/resend-verification", label: "Resend verification" },
];

export default function LoginPage() {
  const { login, notice } = useAuth();
  const { state } = useLocation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const googleProblem = googleMessages[params.get("google")];

  async function submit(credentials) {
    const user = await login(credentials);
    navigate(pageAfterSignIn(state?.next, user.role), { replace: true });
  }

  return (
    <AccountPanel title="Welcome Back" description="Sign in to manage your meal kits.">
      {googleProblem && <p role="alert" className="mb-5 text-sm text-red-700 dark:text-red-300">{googleProblem}</p>}
      <GoogleSignIn next={state?.next} />
      <AccountForm fields={fields} submitLabel="Sign in" onSubmit={submit} links={links} notice={state?.notice || notice} />
    </AccountPanel>
  );
}
