import { randomUUID } from 'node:crypto';
import type { AuditEntry } from '../../../domain/audit-entry.js';
import type { ClientLocation } from '../../../domain/client-location.js';

/** The location columns of a row. */
export function locationRow(location: ClientLocation) {
  return { ip: location.ip, country: location.country, region: location.region, city: location.city };
}

/** An audit row ready to insert. */
export function auditRow(entry: AuditEntry) {
  return {
    id: randomUUID(),
    at: entry.at,
    actor: entry.actor,
    sessionId: entry.sessionId,
    action: entry.action,
    outcome: entry.outcome,
    ...locationRow(entry.location),
  };
}
