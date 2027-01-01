import { lazy, Suspense } from "react";
import { Routes, Route } from "react-router-dom";
import MarketingLayout from "@/components/layout/MarketingLayout";
import RequireAuth from "@/components/auth/RequireAuth";
// Keep HomePage eager for fastest initial LCP; lazy-load secondary routes to shrink initial JS download.
import HomePage from "@/pages/HomePage";
import NotFoundPage from "@/pages/NotFoundPage";

const MealKitsPage = lazy(() => import("@/pages/MealKitsPage"));
const WeeklyMenuPage = lazy(() => import("@/pages/WeeklyMenuPage"));
const BuildBoxPage = lazy(() => import("@/pages/BuildBoxPage"));
const SubscriptionsPage = lazy(() => import("@/pages/SubscriptionsPage"));
const ProductPage = lazy(() => import("@/pages/ProductPage"));
const AboutPage = lazy(() => import("@/pages/AboutPage"));
const ContactPage = lazy(() => import("@/pages/ContactPage"));
const HelpCenterPage = lazy(() => import("@/pages/HelpCenterPage"));
const TrackPage = lazy(() => import("@/pages/TrackPage"));
const LoginPage = lazy(() => import("@/pages/LoginPage"));
const AccountSecurityPage = lazy(() => import("@/pages/AccountSecurityPage"));
const CartPage = lazy(() => import("@/pages/CartPage"));
const CheckoutPage = lazy(() => import("@/pages/CheckoutPage"));
const DashboardPage = lazy(() => import("@/pages/DashboardPage"));
const OrderDetailsPage = lazy(() => import("@/pages/OrderDetailsPage"));
const OrderConfirmationPage = lazy(() => import("@/pages/OrderConfirmationPage"));
const OrderTrackingPage = lazy(() => import("@/pages/OrderTrackingPage"));
const TermsPage = lazy(() => import("@/pages/TermsPage"));
const PrivacyPage = lazy(() => import("@/pages/PrivacyPage"));

const ForgotPasswordPage = lazy(() => import("@/pages/AccountPages").then((m) => ({ default: m.ForgotPasswordPage })));
const RegisterPage = lazy(() => import("@/pages/AccountPages").then((m) => ({ default: m.RegisterPage })));
const ResendVerificationPage = lazy(() => import("@/pages/AccountPages").then((m) => ({ default: m.ResendVerificationPage })));
const ResetPasswordPage = lazy(() => import("@/pages/AccountPages").then((m) => ({ default: m.ResetPasswordPage })));
const VerifyEmailPage = lazy(() => import("@/pages/AccountPages").then((m) => ({ default: m.VerifyEmailPage })));

const AccountLayout = lazy(() => import("@/components/account/AccountLayout"));
const AccountOverviewPage = lazy(() => import("@/pages/account/AccountOverviewPage"));
const AccountProfilePage = lazy(() => import("@/pages/account/AccountProfilePage"));
const AccountPaymentsPage = lazy(() => import("@/pages/account/AccountPaymentsPage"));
const AccountPreferencesPage = lazy(() => import("@/pages/account/AccountPreferencesPage"));
const AccountPrivacyPage = lazy(() => import("@/pages/account/AccountPrivacyPage"));
const AccountReviewsPage = lazy(() => import("@/pages/account/AccountReviewsPage"));
const AccountNotificationsPage = lazy(() => import("@/pages/account/AccountNotificationsPage"));
const AccountSupportListPage = lazy(() => import("@/pages/account/AccountSupportPage").then((m) => ({ default: m.AccountSupportListPage })));
const AccountSupportNewPage = lazy(() => import("@/pages/account/AccountSupportPage").then((m) => ({ default: m.AccountSupportNewPage })));
const AccountSupportDetailPage = lazy(() => import("@/pages/account/AccountSupportPage").then((m) => ({ default: m.AccountSupportDetailPage })));
const OrderHistory = lazy(() => import("@/components/account/OrderHistory"));
const WishlistPanel = lazy(() => import("@/components/account/WishlistPanel"));
const AddressBook = lazy(() => import("@/components/account/AddressBook"));

const DeliveryHomePage = lazy(() => import("@/pages/DeliveryHomePage"));
const DeliveryAgentLayout = lazy(() => import("@/pages/delivery/DeliveryAgentLayout"));
const DeliveryAgentDashboardPage = lazy(() => import("@/pages/delivery/DeliveryAgentDashboardPage"));
const DeliveryAgentAssignmentsPage = lazy(() => import("@/pages/delivery/DeliveryAgentAssignmentsPage"));
const DeliveryAgentAssignmentDetailPage = lazy(() => import("@/pages/delivery/DeliveryAgentAssignmentDetailPage"));
const DeliveryAgentCashLedgerPage = lazy(() => import("@/pages/delivery/DeliveryAgentCashLedgerPage"));
const DeliveryAgentProfilePage = lazy(() => import("@/pages/delivery/DeliveryAgentProfilePage"));

function AdminNotice({ text, children }) {
  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-950 p-6 text-center text-slate-100"><p role="status">{text}</p>{children}</main>;
}

function AdminLoadFailed() {
  return (
    <AdminNotice text="The administration pages could not be loaded. Check your connection. After an update of the website, a reload is enough.">
      <button type="button" onClick={() => window.location.reload()} className="min-h-11 rounded-lg bg-brand-orange px-5 font-semibold text-gray-900">Reload</button>
    </AdminNotice>
  );
}

function RouteFallback() {
  return (
    <div role="status" aria-label="Loading page" className="mx-auto min-h-[60vh] max-w-5xl space-y-4 px-5 py-28">
      <div className="shimmer h-10 w-64" />
      <div className="shimmer h-32 w-full rounded-2xl" />
      <div className="shimmer h-32 w-full rounded-2xl" />
    </div>
  );
}

// Only administrators download these pages.
const AdminRoutes = lazy(() => import("@/pages/admin/AdminRoutes").catch(() => ({ default: AdminLoadFailed })));

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<MarketingLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/meal-kits" element={<MealKitsPage />} />
          <Route path="/weekly-menu" element={<WeeklyMenuPage />} />
          <Route path="/build-your-box" element={<BuildBoxPage />} />
          <Route path="/product/:id" element={<ProductPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/help" element={<HelpCenterPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/resend-verification" element={<ResendVerificationPage />} />
          <Route element={<RequireAuth />}>
            <Route path="/track" element={<TrackPage />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/dashboard/orders/:number" element={<OrderDetailsPage />} />
            <Route path="/dashboard/orders/:number/confirmation" element={<OrderConfirmationPage />} />
            <Route path="/dashboard/security" element={<AccountSecurityPage />} />
          </Route>
          <Route element={<RequireAuth role="CUSTOMER" />}>
            <Route path="/checkout" element={<CheckoutPage />} />
            <Route path="/account" element={<AccountLayout />}>
              <Route index element={<AccountOverviewPage />} />
              <Route path="profile" element={<AccountProfilePage />} />
              <Route path="orders" element={<OrderHistory />} />
              <Route path="orders/:number" element={<OrderDetailsPage />} />
              <Route path="orders/:number/tracking" element={<OrderTrackingPage />} />
              <Route path="subscriptions" element={<SubscriptionsPage />} />
              <Route path="wishlist" element={<WishlistPanel />} />
              <Route path="addresses" element={<AddressBook />} />
              <Route path="payments" element={<AccountPaymentsPage />} />
              <Route path="preferences" element={<AccountPreferencesPage />} />
              <Route path="reviews" element={<AccountReviewsPage />} />
              <Route path="notifications" element={<AccountNotificationsPage />} />
              <Route path="support" element={<AccountSupportListPage />} />
              <Route path="support/new" element={<AccountSupportNewPage />} />
              <Route path="support/:id" element={<AccountSupportDetailPage />} />
              <Route path="security" element={<AccountSecurityPage />} />
              <Route path="privacy" element={<AccountPrivacyPage />} />
            </Route>
          </Route>
          <Route element={<RequireAuth role="DELIVERY_AGENT" />}>
            <Route path="/delivery" element={<DeliveryHomePage />} />
            <Route path="/delivery-agent" element={<DeliveryAgentLayout />}>
              <Route index element={<DeliveryAgentDashboardPage />} />
              <Route path="assignments" element={<DeliveryAgentAssignmentsPage />} />
              <Route path="assignments/:id" element={<DeliveryAgentAssignmentDetailPage />} />
              <Route path="history" element={<DeliveryAgentAssignmentsPage historyOnly />} />
              <Route path="cash-ledger" element={<DeliveryAgentCashLedgerPage />} />
              <Route path="profile" element={<DeliveryAgentProfilePage />} />
            </Route>
          </Route>
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
        </Route>

        <Route element={<RequireAuth role="ADMIN" />}>
          <Route path="/admin/*" element={<Suspense fallback={<AdminNotice text="Loading administration…" />}><AdminRoutes /></Suspense>} />
        </Route>

        <Route path="/404" element={<NotFoundPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </Suspense>
  );
}
