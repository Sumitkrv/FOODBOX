import { privateGet, privateWrite, publicGet } from "./auth-client.js";

function qs(params = {}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") sp.set(k, String(v));
  }
  const text = sp.toString();
  return text ? `?${text}` : "";
}

// Public reviews & help center.
export const fetchReviewSummary = (slug, params, signal) => publicGet(`/products/${encodeURIComponent(slug)}/reviews/summary${qs(params)}`, signal);
export const fetchHelpArticles = (params, signal) => publicGet(`/help/articles${qs(params)}`, signal);
export const fetchHelpArticle = (slug, signal) => publicGet(`/help/articles/${encodeURIComponent(slug)}`, signal);

// Customer reviews.
export const fetchReviewEligibility = (signal) => privateGet("/users/me/review-eligibility", { signal });
export const fetchOwnReviews = (signal) => privateGet("/users/me/reviews", { signal });
export const submitVerifiedReview = (body) => privateWrite("/users/me/reviews", "POST", body);
export const editOwnReview = (id, body) => privateWrite(`/users/me/reviews/${id}`, "PATCH", body);
export const withdrawOwnReview = (id) => privateWrite(`/users/me/reviews/${id}`, "DELETE", {});
export const reportReview = (id, body) => privateWrite(`/reviews/${id}/report`, "POST", body);
export const toggleHelpfulReview = (id) => privateWrite(`/reviews/${id}/helpful`, "POST", {});

// Notifications.
export const fetchNotifications = (params, signal) => privateGet(`/users/me/notifications${qs(params)}`, { signal, envelope: true });
export const fetchUnreadCount = (signal) => privateGet("/users/me/notifications/unread-count", { signal });
export const markNotificationRead = (id) => privateWrite(`/users/me/notifications/${id}/read`, "POST", {});
export const markAllNotificationsRead = (before) => privateWrite("/users/me/notifications/read-all", "POST", before ? { before } : {});

// Customer support tickets.
export const fetchOwnTickets = (params, signal) => privateGet(`/support/tickets${qs(params)}`, { signal, envelope: true });
export const createTicket = (body) => privateWrite("/support/tickets", "POST", body);
export const fetchOwnTicket = (id, signal) => privateGet(`/support/tickets/${id}`, { signal });
export const replyOwnTicket = (id, body) => privateWrite(`/support/tickets/${id}/messages`, "POST", body);
export const reopenTicket = (id, reason) => privateWrite(`/support/tickets/${id}/reopen`, "POST", { reason });

// Admin reviews, support, help & notification deliveries.
export const fetchAdminReviewQueue = (params, signal) => privateGet(`/admin/reviews/queue${qs(params)}`, { signal, envelope: true });
export const moderateAdminReview = (id, body) => privateWrite(`/admin/reviews/${id}/moderate`, "POST", body);
export const replyAdminReview = (id, text) => privateWrite(`/admin/reviews/${id}/reply`, "POST", { text });

export const fetchAdminTickets = (params, signal) => privateGet(`/admin/support/tickets${qs(params)}`, { signal, envelope: true });
export const fetchAdminTicket = (id, signal) => privateGet(`/admin/support/tickets/${id}`, { signal });
export const assignAdminTicket = (id, body) => privateWrite(`/admin/support/tickets/${id}/assign`, "POST", body);
export const replyAdminTicket = (id, body) => privateWrite(`/admin/support/tickets/${id}/reply`, "POST", body);
export const noteAdminTicket = (id, body) => privateWrite(`/admin/support/tickets/${id}/note`, "POST", body);
export const transitionAdminTicket = (id, body) => privateWrite(`/admin/support/tickets/${id}/transition`, "POST", body);

export const fetchAdminHelp = (params, signal) => privateGet(`/admin/help/articles${qs(params)}`, { signal, envelope: true });
export const createHelpArticle = (body) => privateWrite("/admin/help/articles", "POST", body);
export const updateHelpArticle = (id, body) => privateWrite(`/admin/help/articles/${id}`, "PATCH", body);
export const publishHelpArticle = (id, version) => privateWrite(`/admin/help/articles/${id}/publish`, "POST", { version });

export const fetchDeliveryAttempts = (params, signal) => privateGet(`/admin/notifications/deliveries${qs(params)}`, { signal, envelope: true });
export const retryDeliveryAttempt = (id) => privateWrite(`/admin/notifications/deliveries/${id}/retry`, "POST", {});
export const fetchEngagementAnalytics = (signal) => privateGet("/admin/analytics/engagement", { signal });
