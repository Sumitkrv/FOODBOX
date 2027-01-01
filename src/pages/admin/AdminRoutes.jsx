import { Navigate, Route, Routes } from "react-router-dom";
import AdminLayout from "@/layouts/AdminLayout";
import AdminOverviewPage from "@/pages/admin/AdminOverviewPage";
import AdminOrdersPage from "@/pages/admin/AdminOrdersPage";
import AdminOrderDetailsPage from "@/pages/admin/AdminOrderDetailsPage";
import AdminInventoryPage from "@/pages/admin/AdminInventoryPage";
import AdminReceivePage from "@/pages/admin/AdminReceivePage";
import AdminBatchesPage from "@/pages/admin/AdminBatchesPage";
import AdminBatchPage from "@/pages/admin/AdminBatchPage";
import AdminMovementsPage from "@/pages/admin/AdminMovementsPage";
import AdminReservationsPage, { AdminReservationPage } from "@/pages/admin/AdminReservationsPage";
import AdminStockAlertsPage from "@/pages/admin/AdminStockAlertsPage";
import AdminSuppliersPage from "@/pages/admin/AdminSuppliersPage";
import AdminProductsPage from "@/pages/admin/AdminProductsPage";
import AdminProductEditPage from "@/pages/admin/AdminProductEditPage";
import AdminProductPreviewPage from "@/pages/admin/AdminProductPreviewPage";
import AdminCategoriesPage from "@/pages/admin/AdminCategoriesPage";
import AdminRecipesPage from "@/pages/admin/AdminRecipesPage";
import AdminIngredientsPage from "@/pages/admin/AdminIngredientsPage";
import AdminAddOnsPage from "@/pages/admin/AdminAddOnsPage";
import AdminReviewsPage from "@/pages/admin/AdminReviewsPage";
import AdminDeliveryZonesPage from "@/pages/admin/AdminDeliveryZonesPage";
import AdminDeliverySlotsPage from "@/pages/admin/AdminDeliverySlotsPage";
import AdminUsersPage from "@/pages/admin/AdminUsersPage";
import AdminPaymentsPage from "@/pages/admin/AdminPaymentsPage";
import AdminPaymentDetailPage from "@/pages/admin/AdminPaymentDetailPage";
import AdminAnalyticsPage from "@/pages/admin/AdminAnalyticsPage";
import AdminCouponsPage from "@/pages/admin/AdminCouponsPage";
import AdminWeeklyMenusPage from "@/pages/admin/AdminWeeklyMenusPage";
import AdminBoxPlansPage from "@/pages/admin/AdminBoxPlansPage";
import AdminSubscriptionsPage from "@/pages/admin/AdminSubscriptionsPage";
import AdminForecastPage from "@/pages/admin/AdminForecastPage";
import AdminDispatchPage from "@/pages/admin/AdminDispatchPage";
import AdminDeliveryAgentsPage from "@/pages/admin/AdminDeliveryAgentsPage";
import AdminCashHandoversPage from "@/pages/admin/AdminCashHandoversPage";
import AdminExceptionsPage from "@/pages/admin/AdminExceptionsPage";
import AdminReportsPage from "@/pages/admin/AdminReportsPage";
import AdminStaffPage from "@/pages/admin/AdminStaffPage";
import AdminAuditPage from "@/pages/admin/AdminAuditPage";
import AdminSettingsPage from "@/pages/admin/AdminSettingsPage";
import AdminSupportPage from "@/pages/admin/AdminSupportPage";
import AdminHelpPage from "@/pages/admin/AdminHelpPage";
import AdminNotificationsPage from "@/pages/admin/AdminNotificationsPage";
import NotFoundPage from "@/pages/NotFoundPage";

/** Every page below `/admin`. `App.jsx` checks the role first and loads this file only when it is needed. */
export default function AdminRoutes() {
  return (
    <Routes>
      <Route path="products/:id/preview" element={<AdminProductPreviewPage />} />
      <Route element={<AdminLayout />}>
        <Route index element={<AdminOverviewPage />} />
        <Route path="orders" element={<AdminOrdersPage />} />
        <Route path="orders/:number" element={<AdminOrderDetailsPage />} />
        <Route path="inventory" element={<AdminInventoryPage />} />
        <Route path="inventory/receive" element={<AdminReceivePage />} />
        <Route path="inventory/batches" element={<AdminBatchesPage />} />
        <Route path="inventory/batches/:id" element={<AdminBatchPage />} />
        <Route path="inventory/movements" element={<AdminMovementsPage />} />
        <Route path="inventory/reservations" element={<AdminReservationsPage />} />
        <Route path="inventory/reservations/:id" element={<AdminReservationPage />} />
        <Route path="inventory/alerts" element={<AdminStockAlertsPage />} />
        <Route path="suppliers" element={<AdminSuppliersPage />} />
        <Route path="products" element={<AdminProductsPage />} />
        <Route path="products/new" element={<AdminProductEditPage />} />
        <Route path="products/:id/edit" element={<AdminProductEditPage />} />
        <Route path="categories" element={<AdminCategoriesPage />} />
        <Route path="recipes" element={<AdminRecipesPage />} />
        <Route path="ingredients" element={<AdminIngredientsPage />} />
        <Route path="add-ons" element={<AdminAddOnsPage />} />
        <Route path="reviews" element={<AdminReviewsPage />} />
        <Route path="support" element={<AdminSupportPage />} />
        <Route path="help" element={<AdminHelpPage />} />
        <Route path="notifications" element={<AdminNotificationsPage />} />
        <Route path="catalogue" element={<Navigate to="/admin/products" replace />} />
        <Route path="delivery-zones" element={<AdminDeliveryZonesPage />} />
        <Route path="delivery-slots" element={<AdminDeliverySlotsPage />} />
        <Route path="delivery" element={<Navigate to="/admin/delivery-slots" replace />} />
        <Route path="users" element={<AdminUsersPage />} />
        <Route path="customers" element={<Navigate to="/admin/users" replace />} />
        <Route path="payments" element={<AdminPaymentsPage />} />
        <Route path="refunds" element={<Navigate to="/admin/payments" replace />} />
        <Route path="payments/:id" element={<AdminPaymentDetailPage />} />
        <Route path="analytics" element={<AdminAnalyticsPage />} />
        <Route path="exceptions" element={<AdminExceptionsPage />} />
        <Route path="reports" element={<AdminReportsPage />} />
        <Route path="staff" element={<AdminStaffPage />} />
        <Route path="audit" element={<AdminAuditPage />} />
        <Route path="settings" element={<AdminSettingsPage />} />
        <Route path="coupons" element={<AdminCouponsPage />} />
        <Route path="weekly-menus" element={<AdminWeeklyMenusPage />} />
        <Route path="menus" element={<Navigate to="/admin/weekly-menus" replace />} />
        <Route path="box-plans" element={<AdminBoxPlansPage />} />
        <Route path="subscriptions" element={<AdminSubscriptionsPage />} />
        <Route path="subscriptions/forecast" element={<AdminForecastPage />} />
        <Route path="dispatch" element={<AdminDispatchPage />} />
        <Route path="delivery-agents" element={<AdminDeliveryAgentsPage />} />
        <Route path="cash-handovers" element={<AdminCashHandoversPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
