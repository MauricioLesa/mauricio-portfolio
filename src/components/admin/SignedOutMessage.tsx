'use client';

import { useSearchParams } from 'next/navigation';
import { SIGN_IN_FAILED_REASON, loginUrl } from '@/shared/admin-auth';

/** "Signed out", or "Sign-in failed" when the callback sent SIGN_IN_FAILED_REASON; never more detail. */
export function SignedOutMessage() {
  const failed = useSearchParams().get('reason') === SIGN_IN_FAILED_REASON;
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
