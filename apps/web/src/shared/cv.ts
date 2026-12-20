// The CV PDF that `npm run cv:pdf` renders to public/cv.pdf: one source for the "Download CV" link,
// its Cache-Control rule (next.config.ts) and their e2e tests.

export const CV_PDF = {
  /** public/cv.pdf, served by the Next.js server like any public file. */
  href: '/cv.pdf',
  /** The name the browser saves it under (the `download` attribute). */
  fileName: 'Mauricio-Leano-CV.pdf',
} as const;
