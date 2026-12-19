import type { Metadata } from 'next';
import { Suspense } from 'react';
import { SignedOutMessage } from '@/components/admin/SignedOutMessage';

export const metadata: Metadata = { title: 'Signed out', robots: { index: false, follow: false } };

// T061: where Cognito's logout and a failed sign-in land (contract: logout and callback).
export default function SignedOutPage() {
  return (
    <div className="flex flex-col gap-4">
      <Suspense fallback={<p role="status">Loading…</p>}>
        <SignedOutMessage />
      </Suspense>
    </div>
  );
}
