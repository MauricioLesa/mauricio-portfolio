import { CV_PDF } from '@/shared/cv';

/**
 * "Download CV": a plain link to the public PDF, so it works without JavaScript. A plain <a> rather
 * than next/link because the target is a file, not a page.
 */
export function CvDownloadLink({ className }: { className?: string }) {
  return (
    <a href={CV_PDF.href} download={CV_PDF.fileName} className={className} data-analytics-event="cv-download">
      Download CV
    </a>
  );
}
