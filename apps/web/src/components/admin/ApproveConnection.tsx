'use client';

import { useEffect, useState } from 'react';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/components/button-styles';
import { ADMIN_CONNECT_PATH, CSRF_COOKIE, CSRF_HEADER, loginUrl, readCookie } from '@/shared/admin-auth';
import {
  type ApprovalDetails,
  type AppPermission,
  PERMISSION_LABELS,
  answerResponse,
  approvalDetails,
  connectUrl,
  sameOriginUrl,
} from '@/shared/admin-connections';

type View =
  | { state: 'loading' }
  | { state: 'ready'; details: ApprovalDetails }
  | { state: 'expired' }
  | { state: 'answered' }
  | { state: 'nothing_grantable' }
  | { state: 'error' };

/** Thrown when the API answers with a status the page shows as its own view. */
class AnswerRefused extends Error {
  constructor(readonly view: View) {
    super('answer_refused');
  }
}

/** The view for a refused request, or undefined when the status is not one the page explains. */
function refusedView(status: number): View | undefined {
  if (status === 404) return { state: 'expired' };
  if (status === 409) return { state: 'answered' };
  if (status === 422) return { state: 'nothing_grantable' };
  return undefined;
}

/** Shows what an app asks for and lets the admin approve or refuse it; nothing is ever approved without a click. */
export function ApproveConnection({ id }: { id: string }) {
  const [view, setView] = useState<View>({ state: 'loading' });
  const [write, setWrite] = useState(true);
  const [answering, setAnswering] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const response = await fetch(connectUrl(id), { cache: 'no-store' });
      if (response.status === 401) {
        window.location.assign(loginUrl(window.location.pathname));
        return;
      }
      const refused = refusedView(response.status);
      const details = response.ok ? approvalDetails.safeParse(await response.json()) : undefined;
      if (cancelled) return;
      setView(refused ?? (details?.success ? { state: 'ready', details: details.data } : { state: 'error' }));
    })().catch(() => !cancelled && setView({ state: 'error' }));
    return () => {
      cancelled = true;
    };
  }, [id]);

  /** Sends the answer once; the buttons stay disabled from the first click on. */
  async function answer(action: 'approve' | 'refuse', permissions: AppPermission[] = []) {
    setAnswering(true);
    try {
      const response = await fetch(connectUrl(id, action), {
        method: 'POST',
        headers: { [CSRF_HEADER]: readCookie(document.cookie, CSRF_COOKIE) ?? '', 'Content-Type': 'application/json' },
        body: action === 'approve' ? JSON.stringify({ permissions }) : undefined,
      });
      const refused = refusedView(response.status);
      if (refused) throw new AnswerRefused(refused);
      const body = response.ok ? answerResponse.safeParse(await response.json()) : undefined;
      // The OAuth server lives on this site; an address anywhere else is never followed.
      const next = body?.success ? sameOriginUrl(body.data.redirectTo, window.location.origin) : undefined;
      if (next === undefined) throw new Error('answer failed');
      window.location.assign(next);
    } catch (error) {
      setView(error instanceof AnswerRefused ? error.view : { state: 'error' });
    }
  }

  if (view.state === 'loading') return <p role="status">Loading the request…</p>;
  if (view.state === 'expired') return <p role="alert">This request has expired or was started in another browser. Start again from the app.</p>;
  if (view.state === 'answered') return <p role="alert">This request was already answered. Start again from the app if you need to.</p>;
  if (view.state === 'nothing_grantable') return <p role="alert">This app asked for nothing it can be granted, so it can’t be approved.</p>;
  if (view.state === 'error') {
    return (
      <p role="alert">
        Something went wrong. <a href={loginUrl(`${ADMIN_CONNECT_PATH}/${encodeURIComponent(id)}`)}>Sign in again</a>, or start again from the app.
      </p>
    );
  }

  const { details } = view;
  const asksWrite = details.permissions.includes('kanban:write');
  const chosen: AppPermission[] = asksWrite && write ? ['kanban:read', 'kanban:write'] : ['kanban:read'];
  return (
    <div className="flex flex-col gap-5">
      <p>
        <strong data-testid="client-name">{details.clientName}</strong> wants to connect to your workspace. It will receive access at{' '}
        <strong data-testid="redirect-host">{details.redirectHost}</strong>.
      </p>
      {details.loopback && (
        <p role="note" className="rounded border border-accent p-3">
          This address is on your own computer, and any program on this computer could be the one asking. Approve only if you just started this
          sign-in yourself.
        </p>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-medium">It will be able to</legend>
        <label className="flex items-start gap-2">
          <input type="checkbox" checked disabled className="mt-1" />
          <span>
            {PERMISSION_LABELS['kanban:read']} <span className="text-sm">(always included)</span>
          </span>
        </label>
        {asksWrite && (
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={write} onChange={(event) => setWrite(event.target.checked)} disabled={answering} className="mt-1" />
            <span>{PERMISSION_LABELS['kanban:write']}</span>
          </label>
        )}
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={PRIMARY_BUTTON} onClick={() => answer('approve', chosen)} disabled={answering}>
          Approve
        </button>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => answer('refuse')} disabled={answering}>
          Refuse
        </button>
      </div>
      {answering && <p role="status">Sending your answer…</p>}
    </div>
  );
}
