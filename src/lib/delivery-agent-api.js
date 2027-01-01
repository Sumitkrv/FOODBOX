// API helpers for Phase 13 delivery agent portal, customer live tracking, dispatch, and cash handovers.
import { privateGet, privateWrite } from "./auth-client.js";

const queryOf = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

/* ---------- Delivery Agent ---------- */

export const fetchAgentProfile = (signal) => privateGet("/delivery-agent/me", { signal });
export const updateAgentProfile = (body) => privateWrite("/delivery-agent/me", "PATCH", body);
export const fetchAgentAssignments = (params, signal) => privateGet(`/delivery-agent/assignments${queryOf(params)}`, { signal, envelope: true });
export const fetchAgentAssignment = (id, signal) => privateGet(`/delivery-agent/assignments/${encodeURIComponent(id)}`, { signal });
export const acceptAgentAssignment = (id, version) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/accept`, "POST", { version });
export const declineAgentAssignment = (id, body) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/decline`, "POST", body);
export const pickupAgentAssignment = (id, body) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/pickup`, "POST", body);
export const startAgentTracking = (id) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/tracking/start`, "POST", {});
export const sendAgentLocation = (id, sample) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/tracking/location`, "POST", sample);
export const stopAgentTracking = (id) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/tracking/stop`, "POST", {});
export const completeAgentAssignment = (id, body) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/complete`, "POST", body);
export const failAgentAssignment = (id, body) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/fail`, "POST", body);
export const collectAgentCod = (id, body) => privateWrite(`/delivery-agent/assignments/${encodeURIComponent(id)}/cod-collection`, "POST", body);
export const fetchAgentCashLedger = (signal) => privateGet("/delivery-agent/cash-ledger", { signal });

/* ---------- Customer tracking & proof code ---------- */

export const fetchOrderTracking = (orderNumber, signal) => privateGet(`/orders/${encodeURIComponent(orderNumber)}/tracking`, { signal });
export const issueOrderDeliveryCode = (orderNumber) => privateWrite(`/orders/${encodeURIComponent(orderNumber)}/delivery-code`, "POST", {});

/* ---------- Admin dispatch & cash handovers ---------- */

export const adminListDeliveryAgents = (signal) => privateGet("/admin/delivery-agents", { signal });
export const adminCreateDeliveryAgent = (body) => privateWrite("/admin/delivery-agents", "POST", body);
export const adminUpdateDeliveryAgent = (id, body) => privateWrite(`/admin/delivery-agents/${encodeURIComponent(id)}`, "PATCH", body);

export const adminFetchDispatch = (params, signal) => privateGet(`/admin/dispatch${queryOf(params)}`, { signal });
export const adminAssignDelivery = (orderNumber, agentId) => privateWrite(`/admin/orders/${encodeURIComponent(orderNumber)}/assign-delivery`, "POST", { agentId });
export const adminReassignDelivery = (orderNumber, body) => privateWrite(`/admin/orders/${encodeURIComponent(orderNumber)}/reassign-delivery`, "POST", body);
export const adminResolveDeliveryException = (orderNumber, body) => privateWrite(`/admin/orders/${encodeURIComponent(orderNumber)}/resolve-delivery-exception`, "POST", body);

export const adminListCashHandovers = (params, signal) => privateGet(`/admin/cash-handovers${queryOf(params)}`, { signal, envelope: true });
export const adminRecordCashHandover = (body) => privateWrite("/admin/cash-handovers", "POST", body);
export const adminReconcileCashHandover = (id, body) => privateWrite(`/admin/cash-handovers/${encodeURIComponent(id)}/reconcile`, "POST", body);
