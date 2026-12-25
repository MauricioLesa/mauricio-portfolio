import type { IncomingMessage, ServerResponse } from 'node:http';
import { errors, type default as Provider } from 'oidc-provider';
import type { ApprovalRequest, ApprovalRequests, BrowserExchange } from '../../application/ports/approval-requests.js';
import { AGENT_PERMISSIONS, type Permission } from '../../domain/permissions.js';

/** The Node request and response inside an exchange. */
function node(exchange: BrowserExchange): [IncomingMessage, ServerResponse] {
  return [exchange.request as IncomingMessage, exchange.response as ServerResponse];
}

/** ApprovalRequests over oidc-provider's interactions, found through their signed cookie only. */
export class OidcApprovalRequests implements ApprovalRequests {
  constructor(
    private readonly provider: Provider,
    private readonly resource: string,
  ) {}

  async find(id: string, exchange: BrowserExchange): Promise<ApprovalRequest | undefined> {
    let interaction;
    try {
      // Reads the id from the signed cookie, never from the URL: a link sent to someone else finds nothing.
      interaction = await this.provider.interactionDetails(...node(exchange));
    } catch (error) {
      if (error instanceof errors.SessionNotFound) return undefined;
      throw error;
    }
    if (interaction.uid !== id) return undefined;
    const clientId = String(interaction.params.client_id);
    const client = await this.provider.Client.find(clientId);
    return {
      id,
      clientId,
      clientName: client?.clientName ?? clientId,
      redirectUri: String(interaction.params.redirect_uri),
      requestedScopes: String(interaction.params.scope ?? '').split(' ').filter(Boolean),
      answered: interaction.result !== undefined,
    };
  }

  async grant(request: ApprovalRequest, accountId: string, permissions: readonly Permission[]): Promise<string> {
    const grant = new this.provider.Grant({ accountId, clientId: request.clientId });
    grant.addResourceScope(this.resource, [...permissions]);
    // Refused scopes count as answered, so the library does not ask for them again when the app resumes.
    const refused = request.requestedScopes.filter((scope) => !(permissions as readonly string[]).includes(scope));
    const isAgentPermission = (scope: string) => (AGENT_PERMISSIONS as readonly string[]).includes(scope);
    grant.rejectResourceScope(this.resource, refused.filter(isAgentPermission));
    grant.rejectOIDCScope(refused.filter((scope) => !isAgentPermission(scope)));
    return grant.save();
  }

  approve(exchange: BrowserExchange, accountId: string, grantId: string): Promise<string> {
    return this.provider.interactionResult(...node(exchange), { login: { accountId, remember: false }, consent: { grantId } }, { mergeWithLastSubmission: false });
  }

  refuse(exchange: BrowserExchange): Promise<string> {
    return this.provider.interactionResult(
      ...node(exchange),
      { error: 'access_denied', error_description: 'The admin refused the app.' },
      { mergeWithLastSubmission: false },
    );
  }
}
