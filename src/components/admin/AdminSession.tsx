'use client';

import { useEffect, useState } from 'react';
import { PRIMARY_BUTTON } from '@/components/button-styles';
import {
  type AdminSession as Session,
  CSRF_COOKIE,
  CSRF_HEADER,
  LOGOUT_URL,
  SESSION_URL,
  loginUrl,
  logoutResponse,
  readCookie,
  sessionResponse,
} from '@/shared/admin-auth';

type View = { state: 'loading' } | { state: 'signed-in'; session: Session } | { state: 'error' };

/** Shows who is signed in, or sends the browser to sign in; the page itself holds no data. */
export function AdminSession() {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const response = await fetch(SESSION_URL, { cache: 'no-store' });
      if (response.status === 401) {
        window.location.assign(loginUrl(window.location.pathname));
        return;
      }
      const session = response.ok ? sessionResponse.safeParse(await response.json()) : undefined;
      if (!cancelled) setView(session?.success ? { state: 'signed-in', session: session.data } : { state: 'error' });
    })().catch(() => !cancelled && setView({ state: 'error' }));
    return () => {
      cancelled = true;
    };
  }, []);

  async function signOut() {
    setSigningOut(true);
    try {
      const response = await fetch(LOGOUT_URL, {
        method: 'POST',
        headers: { [CSRF_HEADER]: readCookie(document.cookie, CSRF_COOKIE) ?? '' },
      });
      const body = response.ok ? logoutResponse.safeParse(await response.json()) : undefined;
      if (!body?.success) throw new Error('sign-out failed');
      // Cognito ends its own sign-in session, then returns to the signed-out page.
      window.location.assign(body.data.logoutUrl);
    } catch {
      setSigningOut(false);
      setView({ state: 'error' });
    }
  }

  if (view.state === 'loading') return <p role="status">Checking your session…</p>;
  if (view.state === 'error') {
    return (
      <p role="alert">
        Something went wrong. <a href={loginUrl()}>Sign in again</a>.
      </p>
    );
  }

  const { session } = view;
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
        <dt className="font-medium">Signed in as</dt>
        <dd data-testid="admin-email">{session.user.email}</dd>
        <dt className="font-medium">Role</dt>
        <dd>{session.role}</dd>
        <dt className="font-medium">Session ends by</dt>
        <dd>
          <time dateTime={session.expiresAt}>{new Date(session.expiresAt).toLocaleString()}</time>
        </dd>
      </dl>
      <div>
        <button type="button" className={PRIMARY_BUTTON} onClick={signOut} disabled={signingOut}>
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </div>
  );
}
