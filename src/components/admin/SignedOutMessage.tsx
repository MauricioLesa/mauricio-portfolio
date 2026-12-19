'use client';

import { useSearchParams } from 'next/navigation';
import { loginUrl } from '@/shared/admin-auth';

/** "Signed out", or "Sign-in failed" when the callback sent `reason=signin_failed`; never more detail. */
export function SignedOutMessage() {
  const failed = useSearchParams().get('reason') === 'signin_failed';
  return (
    <>
      <h1 className="text-3xl font-bold">{failed ? 'Sign-in failed' : 'Signed out'}</h1>
      <p>{failed ? 'The sign-in did not complete.' : 'You are signed out.'}</p>
      <p>
        <a href={loginUrl()}>Sign in</a>
      </p>
    </>
  );
}
