import type { Permission } from '../../domain/permissions.js';

/** Injection token for the ApprovalRequests port. */
export const APPROVAL_REQUESTS = Symbol('ApprovalRequests');

/** The browser's request and response an answer arrives on; only the adapter looks inside them. */
export interface BrowserExchange {
  readonly request: unknown;
  readonly response: unknown;
}

/** An app's sign-in waiting for the admin to approve or refuse it. */
export interface ApprovalRequest {
  readonly id: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUri: string;
  /** The scopes the app asked for, as it sent them. */
  readonly requestedScopes: readonly string[];
  /** True once approved or refused, until the app picks the answer up. */
  readonly answered: boolean;
}

/** The OAuth server's pending sign-ins, each answerable only from the browser that started it. */
export interface ApprovalRequests {
  /** The request with this id that this browser started; undefined when missing, expired, tampered with or for another id. */
  find(id: string, exchange: BrowserExchange): Promise<ApprovalRequest | undefined>;
  /** Grants the permissions to the app for the account, marking the rest of its request as refused; returns the grant's id. */
  grant(request: ApprovalRequest, accountId: string, permissions: readonly Permission[]): Promise<string>;
  /** Records the approval for the app to pick up; returns where the browser goes next. */
  approve(exchange: BrowserExchange, accountId: string, grantId: string): Promise<string>;
  /** Records the refusal for the app to pick up; returns where the browser goes next. */
  refuse(exchange: BrowserExchange): Promise<string>;
}
