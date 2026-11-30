import type { Metadata } from 'next';
import { PRIMARY_BUTTON } from '@/components/button-styles';
import { CvDownloadLink } from '@/components/CvDownloadLink';

// T120 / FR-010: where an expired, unknown or malformed CV link ends (CV_PAGES.linkExpired).
// Static and outside the menu; it reads no user input, so nothing from the link is echoed back.
export const metadata: Metadata = { title: 'CV link expired', robots: { index: false } };

export default function CvLinkExpiredPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-3xl font-bold">CV link expired</h1>
      <p role="status">This download link has expired.</p>
      <p>
        <CvDownloadLink label="Request a new link" className={PRIMARY_BUTTON} />
      </p>
    </div>
  );
}
