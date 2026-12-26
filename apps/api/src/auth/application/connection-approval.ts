import type { Clock } from '../../shared/application/ports/clock.js';
import type { RandomSource } from '../../shared/application/ports/random-source.js';
import { auditEntry } from '../domain/audit-entry.js';
import type { ClientLocation } from '../domain/client-location.js';
import { newConnection } from '../domain/connection.js';
import { approvedPermissions, grantablePermissions, type Permission } from '../domain/permissions.js';
import { redirectTarget } from '../domain/redirect-target.js';
import type { Session } from '../domain/session.js';
import type { ApprovalRequests, BrowserExchange } from './ports/approval-requests.js';
import type { ConnectionStore } from './ports/connection-store.js';

/** What the approval page shows about an app's request. */
export interface ApprovalDetails {
  clientName: string;
  redirectHost: string;
  /** The app receives the access on the admin's own machine. */
  loopback: boolean;
  /** What the app asked for that it may be granted. */
  permissions: Permission[];
}

/** How an answer ended: where the browser goes next, or why nothing was done. */
export type AnswerResult = { ok: true; redirectTo: string } | { ok: false; reason: 'not_found' | 'answered' | 'nothing_grantable' };

/** One answer to a request: who gives it, from which browser and where. */
export interface Answer {
  id: string;
  exchange: BrowserExchange;
  session: Pick<Session, 'id' | 'userSub'>;
  location: ClientLocation;
}

/** Shows, approves or refuses an app's sign-in, each from the browser that started it. */
export class ConnectionApproval {
  constructor(
    private readonly requests: ApprovalRequests,
    private readonly connections: ConnectionStore,
    private readonly random: RandomSource,
    private readonly clock: Clock,
  ) {}

  /** The request's details, or undefined when this browser has no such request. */
  async details(id: string, exchange: BrowserExchange): Promise<ApprovalDetails | undefined> {
    const request = await this.requests.find(id, exchange);
    if (request === undefined) return undefined;
    const { host, loopback } = redirectTarget(request.redirectUri);
    return { clientName: request.clientName, redirectHost: host, loopback, permissions: grantablePermissions(request.requestedScopes) };
  }

  /** Grants the app what it asked for and the admin chose; the app can use it only after every record is saved. */
  async approve(answer: Answer, chosen: readonly Permission[]): Promise<AnswerResult> {
    const request = await this.requests.find(answer.id, answer.exchange);
    if (request === undefined) return { ok: false, reason: 'not_found' };
    if (request.answered) return { ok: false, reason: 'answered' };
    const permissions = approvedPermissions(request.requestedScopes, chosen);
    if (permissions.length === 0) return { ok: false, reason: 'nothing_grantable' };
    const now = this.clock.now();
    const { userSub } = answer.session;
    // The grant is useless until the last step hands it to the app, so a failure in between leaves no access.
    const grantId = await this.requests.grant(request, userSub, permissions);
    await this.connections.create({
      connection: newConnection({ id: this.random.uuid(), clientId: request.clientId, clientName: request.clientName, userSub, permissions }, now),
      grantId,
      audit: auditEntry('connection_approved', answer.session, 'ok', now, answer.location),
    });
    return { ok: true, redirectTo: await this.requests.approve(answer.exchange, userSub, grantId) };
  }

  /** Records the refusal, then tells the app. */
  async refuse(answer: Answer): Promise<AnswerResult> {
    const request = await this.requests.find(answer.id, answer.exchange);
    if (request === undefined) return { ok: false, reason: 'not_found' };
    if (request.answered) return { ok: false, reason: 'answered' };
    await this.connections.recordRefusal(auditEntry('connection_refused', answer.session, 'ok', this.clock.now(), answer.location));
    return { ok: true, redirectTo: await this.requests.refuse(answer.exchange) };
  }
}
