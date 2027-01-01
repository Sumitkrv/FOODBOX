import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Mail, ShieldCheck } from "lucide-react";
import { accountCard, AccountPageHeader } from "@/components/account/AccountLayout";
import { useAuth } from "@/context/auth-context";
import { confirmEmailChange, reauthenticatePassword, requestEmailChange, updateProfile } from "@/lib/account-api";
import { normalizePhone } from "@/lib/address-validation";

const inputClass = "mt-1 min-h-11 w-full rounded-xl border border-gray-300 bg-white px-3 text-sm dark:border-gray-700 dark:bg-gray-800";

export default function AccountProfilePage() {
  const { user, restore, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name ?? "");
  const [phone, setPhone] = useState(user?.phone ?? "");
  const [saving, setSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState("");
  const [profileError, setProfileError] = useState("");

  const [reauthPassword, setReauthPassword] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [reauthUntil, setReauthUntil] = useState(null);
  const [emailNotice, setEmailNotice] = useState("");
  const [emailError, setEmailError] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);

  const hasPassword = user?.signInMethods?.includes("password");

  // Handle email change confirmation token passed in URL fragment (#emailChangeToken=...)
  useEffect(() => {
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const token = hashParams.get("emailChangeToken");
    if (!token) return;
    let active = true;
    confirmEmailChange(token).then(
      async (result) => {
        if (!active) return;
        setEmailNotice(result.message);
        await signOut();
        navigate("/login", { state: { notice: result.message }, replace: true });
      },
      (error) => {
        if (active) setEmailError(error.message);
      },
    );
    return () => { active = false; };
  }, [location.hash, signOut, navigate]);

  async function handleSaveProfile(event) {
    event.preventDefault();
    setSaving(true);
    setProfileNotice("");
    setProfileError("");
    try {
      const normalized = phone.trim() ? normalizePhone(phone.trim()) : null;
      await updateProfile({ name: name.trim(), phone: normalized });
      await restore();
      setPhone(normalized ?? "");
      setProfileNotice("Profile updated.");
    } catch (error) {
      setProfileError(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleReauth(event) {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError("");
    setEmailNotice("");
    try {
      const proof = await reauthenticatePassword(reauthPassword);
      setReauthUntil(proof.expiresAt);
      setReauthPassword("");
      setEmailNotice("Password confirmed. You can request a login email change now.");
    } catch (error) {
      setEmailError(error.message);
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleEmailChange(event) {
    event.preventDefault();
    setEmailBusy(true);
    setEmailError("");
    setEmailNotice("");
    try {
      const result = await requestEmailChange(newEmail.trim());
      setEmailNotice(result.message);
      setNewEmail("");
    } catch (error) {
      setEmailError(error.message);
    } finally {
      setEmailBusy(false);
    }
  }

  const dirty = name.trim() !== (user?.name ?? "") || phone.trim() !== (user?.phone ?? "");

  return (
    <div className="space-y-6">
      <AccountPageHeader
        title="Profile & Identity"
        subtitle="Manage your display name, contact number, and verified login email address."
      />

      <form onSubmit={handleSaveProfile} className={`${accountCard} space-y-4`}>
        <h2 className="text-lg font-extrabold">Personal details</h2>
        {profileError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{profileError}</p>}
        {profileNotice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{profileNotice}</p>}

        <label className="block text-sm font-semibold">
          Display name
          <input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </label>

        <label className="block text-sm font-semibold">
          Optional contact phone number
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+919000000000" className={inputClass} />
          <span className="mt-1 block text-xs font-normal text-gray-500">
            Status: <strong>{user?.phone ? "Unverified contact number" : "Not provided"}</strong>. SMS/OTP verification is not configured, so phone numbers are never used for sign-in or password recovery.
          </span>
        </label>

        <div className="flex items-center gap-3 pt-1">
          <button type="submit" disabled={saving || !dirty} className="btn-primary px-5 py-2.5 text-sm disabled:opacity-45">
            {saving ? "Saving…" : "Save changes"}
          </button>
          {dirty && <span className="text-xs text-amber-700 dark:text-amber-300">Unsaved changes</span>}
        </div>
      </form>

      <section className={`${accountCard} space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-lg font-extrabold">
            <Mail className="h-5 w-5 text-brand-orange" aria-hidden="true" /> Login email address
          </h2>
          <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200">
            {user?.emailVerified ? "Verified" : "Unverified"}
          </span>
        </div>
        <p className="text-sm text-gray-700 dark:text-gray-200">Current login email: <strong>{user?.email}</strong></p>

        {emailError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{emailError}</p>}
        {emailNotice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">{emailNotice}</p>}

        {!hasPassword ? (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
            This account uses Google sign-in only. Login email changes require password-based reauthentication.
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <form onSubmit={handleReauth} className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
              <p className="flex items-center gap-1.5 text-sm font-bold"><ShieldCheck className="h-4 w-4 text-emerald-600" aria-hidden="true" /> Step 1: Confirm password</p>
              <label className="block text-xs font-semibold">
                Current password
                <input required type="password" value={reauthPassword} onChange={(e) => setReauthPassword(e.target.value)} className={inputClass} />
              </label>
              <button type="submit" disabled={emailBusy} className="btn-secondary px-4 py-2 text-xs">
                {reauthUntil ? "Reconfirm password" : "Confirm password"}
              </button>
            </form>

            <form onSubmit={handleEmailChange} className="space-y-3 rounded-2xl border border-gray-200 p-4 dark:border-gray-800">
              <p className="text-sm font-bold">Step 2: Request new email</p>
              <label className="block text-xs font-semibold">
                New email address
                <input required type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="name@example.com" className={inputClass} />
              </label>
              <button type="submit" disabled={emailBusy} className="btn-primary px-4 py-2 text-xs">
                Send verification link
              </button>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
