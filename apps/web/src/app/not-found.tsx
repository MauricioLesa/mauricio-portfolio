import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = { title: 'Page not found' };

// T030: shown for unknown URLs and for notFound() (an unknown case study), inside the root layout,
// so the menu and footer stay available. Next.js adds noindex. The status is 404 when Next.js knows
// before streaming starts; a notFound() thrown after streaming has started keeps a 200.
export default function NotFound() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">Page not found</h1>
      <p>There is no page at this address. It may have moved, or the link may be mistyped.</p>
      <p>
        <Link href="/">Go to the home page</Link>, or see the <Link href="/projects">projects</Link>.
      </p>
    </div>
  );
}
