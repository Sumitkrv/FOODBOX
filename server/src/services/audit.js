import { AuditEvent } from "../models/index.js";

/**
 * Records a catalogue or stock change in the same transaction, so a change is never saved without its record.
 * Only the names of changed fields are kept, not their values.
 */
export async function recordAudit(session, { actor, service, requestId, operationId }, { resourceType, action, resource, label, fields = [], reason, outcome }) {
  await AuditEvent.create([{
    type: `${resourceType}_${action}`, actor, service, requestId, operationId, resourceType, resource,
    label: label?.slice(0, 200), fields: fields.slice(0, 60), ...(reason && { reason: reason.slice(0, 300) }), ...(outcome && { outcome }),
  }], { session: session ?? undefined });
}
