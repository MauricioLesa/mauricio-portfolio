'use client'; // Error boundaries must be Client Components.

import Link from 'next/link';

// T030: the fallback when a page throws while rendering. It renders inside the root layout, so the
// menu and footer stay available. Errors from Server Components arrive with a generic message in
// production, so nothing from `error` is shown to the visitor.
export default function ErrorPage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">Something went wrong</h1>
      <p role="alert">This page couldn&apos;t be shown. Please try again in a moment.</p>
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => retry()} className="rounded border border-border px-4 py-2 font-semibold">
          Try again
        </button>
        <Link href="/">Go to the home page</Link>
      </div>
    </div>
  );
}
