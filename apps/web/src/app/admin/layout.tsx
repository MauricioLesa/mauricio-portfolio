import { connection } from 'next/server';
import { Suspense, type ReactNode } from 'react';

// T060 (FR-006): the admin pages render per request so their scripts carry that request's CSP nonce
// (set by src/proxy.ts). Only the root layout's shell stays prerendered.

/** Renders its children at request time, never at build time. */
async function PerRequest({ children }: { children: ReactNode }) {
  await connection();
  return children;
}

/** The admin pages' layout: everything below it waits for the request. */
export default function AdminLayout({ children }: LayoutProps<'/admin'>) {
  return (
    <Suspense fallback={null}>
      <PerRequest>{children}</PerRequest>
    </Suspense>
  );
}
