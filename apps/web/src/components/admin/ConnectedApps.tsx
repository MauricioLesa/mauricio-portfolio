'use client';

import { useCallback, useEffect, useState } from 'react';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/components/button-styles';
import { CSRF_COOKIE, CSRF_HEADER, readCookie } from '@/shared/admin-auth';
import {
  APP_PERMISSIONS,
  type AppPermission,
  type ConnectionView,
  CONNECTIONS_URL,
  PERMISSION_LABELS,
  STATE_LABELS,
  connectionsResponse,
  revokeUrl,
} from '@/shared/admin-connections';

type View = { state: 'loading' } | { state: 'ready'; connections: ConnectionView[] } | { state: 'signed-out' } | { state: 'error' };

/** What a list request found: the connections, a signed-out browser, or nothing usable. */
type Loaded = ConnectionView[] | 'signed-out' | undefined;

/** The view for what a list request found. */
function viewOf(loaded: Loaded): View {
  if (loaded === 'signed-out') return { state: 'signed-out' };
  return loaded ? { state: 'ready', connections: loaded } : { state: 'error' };
}

/** A date as the admin's browser writes it. */
function When({ value }: { value: string }) {
  return <time dateTime={value}>{new Date(value).toLocaleDateString()}</time>;
}

/** A permission in plain words; one the page does not know is shown as it is. */
function permissionLabel(permission: string): string {
  return (APP_PERMISSIONS as readonly string[]).includes(permission) ? PERMISSION_LABELS[permission as AppPermission] : permission;
}

/** The apps the admin connected, each revocable after a confirmation in the page. */
export function ConnectedApps() {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [confirming, setConfirming] = useState<string | undefined>();
  const [revoking, setRevoking] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (): Promise<Loaded> => {
    const response = await fetch(CONNECTIONS_URL, { cache: 'no-store' });
    if (response.status === 401) return 'signed-out';
    const body = response.ok ? connectionsResponse.safeParse(await response.json()) : undefined;
    return body?.success ? body.data.connections : undefined;
  }, []);

  useEffect(() => {
    let cancelled = false;
    load()
      .then((loaded) => !cancelled && setView(viewOf(loaded)))
      .catch(() => !cancelled && setView({ state: 'error' }));
    return () => {
      cancelled = true;
    };
  }, [load]);

  /** Revokes the confirmed connection, then reloads the list. */
  async function revoke(id: string) {
    setRevoking(true);
    setFailed(false);
    try {
      const response = await fetch(revokeUrl(id), { method: 'POST', headers: { [CSRF_HEADER]: readCookie(document.cookie, CSRF_COOKIE) ?? '' } });
      if (!response.ok) throw new Error('revoke failed');
      setView(viewOf(await load()));
      setConfirming(undefined);
    } catch {
      setFailed(true);
    } finally {
      setRevoking(false);
    }
  }

  if (view.state === 'loading') return <p role="status">Loading connected apps…</p>;
  // AdminSession sends a signed-out browser to sign in; an error here would only flash before it leaves.
  if (view.state === 'signed-out') return null;
  if (view.state === 'error') return <p role="alert">Connected apps could not be loaded.</p>;
  if (view.connections.length === 0) return <p>No app is connected.</p>;

  return (
    <div className="flex flex-col gap-3">
      {failed && <p role="alert">The app could not be revoked. Try again.</p>}
      <ul className="flex flex-col gap-3">
        {view.connections.map((connection) => (
          <li key={connection.id} className="flex flex-col gap-2 rounded border border-accent/40 p-4" data-testid="connection">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">{connection.clientName}</span>
              <span className="text-sm">{STATE_LABELS[connection.state]}</span>
            </div>
            <ul className="list-disc pl-5 text-sm">
              {connection.permissions.map((permission) => (
                <li key={permission}>{permissionLabel(permission)}</li>
              ))}
            </ul>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
              <dt>Connected</dt>
              <dd>
                <When value={connection.createdAt} />
              </dd>
              <dt>Last used</dt>
              <dd>
                <When value={connection.lastUsedAt} />
              </dd>
              <dt>{connection.state === 'active' ? 'Ends on' : 'Ended on'}</dt>
              <dd>
                <When value={connection.endsAt} />
              </dd>
            </dl>
            {connection.state === 'active' &&
              (confirming === connection.id ? (
                <div className="flex flex-wrap items-center gap-3" role="group" aria-label={`Confirm revoking ${connection.clientName}`}>
                  <span className="text-sm">{connection.clientName} will lose access at once.</span>
                  <button type="button" className={PRIMARY_BUTTON} onClick={() => revoke(connection.id)} disabled={revoking}>
                    {revoking ? 'Revoking…' : 'Yes, revoke'}
                  </button>
                  <button type="button" className={SECONDARY_BUTTON} onClick={() => setConfirming(undefined)} disabled={revoking}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div>
                  <button type="button" className={SECONDARY_BUTTON} onClick={() => setConfirming(connection.id)}>
                    Revoke
                  </button>
                </div>
              ))}
          </li>
        ))}
      </ul>
    </div>
  );
}
