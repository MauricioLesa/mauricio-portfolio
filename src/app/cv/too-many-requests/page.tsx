import type { Metadata } from 'next';
import Link from 'next/link';
import { ContactLink } from '@/components/ContactLink';

// T120 / FR-032: where /api/cv/link sends a visitor past the hourly limit. Static and outside the
// menu; it reads no user input.
export const metadata: Metadata = { title: 'Too many CV requests', robots: { index: false } };

export default function CvTooManyRequestsPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">Too many CV requests</h1>
      <p role="status">You&apos;ve requested the CV several times in the last hour. Please try again later.</p>
      <p>
        <ContactLink /> or go <Link href="/cv">back to the CV</Link>.
      </p>
    </div>
  );
}
