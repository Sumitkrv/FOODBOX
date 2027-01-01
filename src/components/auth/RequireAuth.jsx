import { Link, Navigate, Outlet, useLocation } from "react-router-dom";
import { useIsPresent } from "framer-motion";
import { useAuth } from "@/context/auth-context";
import { pageAfterSignIn } from "@/lib/return-path";

const roleNames = { CUSTOMER: "a customer", ADMIN: "an administrator", DELIVERY_AGENT: "a delivery agent" };

// Keeps pages from showing to the wrong person. The API makes the real decision on every request.
export default function RequireAuth({ role }) {
  const { user, status, restore, notice, expired } = useAuth();
  const { pathname, search } = useLocation();
  const isPresent = useIsPresent();
  if (status === "loading") return <p className="px-6 py-36 text-center" role="status">Checking your session…</p>;
  if (status === "unavailable") return (
    <div className="px-6 py-36 text-center">
      <p role="alert">Your session could not be checked.</p>
      <button type="button" onClick={restore} className="btn-secondary mt-4">Try again</button>
    </div>
  );
  if (!user) {
    // After a deliberate sign-out there is no page to come back to.
    const next = notice && !expired ? undefined : `${pathname}${search}`;
    return isPresent ? <Navigate to="/login" replace state={{ notice, next }} /> : null;
  }
  if (role && user.role !== role) return (
    <div className="px-6 py-36 text-center">
      <h1 className="text-2xl font-bold">Access restricted</h1>
      <p className="mt-2">This area requires {roleNames[role]} account.</p>
      <Link to={pageAfterSignIn(null, user.role)} className="btn-secondary mt-4">Go to your account</Link>
    </div>
  );
  return <Outlet key={user.id} />;
}
