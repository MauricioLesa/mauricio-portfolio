import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import type { Cv } from '../src/server/content';
import { GITHUB_PROFILE, LINKEDIN_PROFILE } from '../src/shared/profile-links';

// T122: the CV as a one-page, one-column PDF with real text (so applicant tracking systems can read
// it), rendered by headless Chromium. Kept apart from cv-pdf.ts so tests can render without a CLI.

/** The design is one page; cv-pdf.ts fails a longer render, before a deploy can ship it. */
export const CV_MAX_PAGES = 1;

// English month names regardless of the machine's locale or ICU data (the PDF is in English).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const escapeHtml = (text: string | number) =>
  String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A CV date: "2025-09" → "Sep 2025", "2024" stays "2024", null (a current role) → "Present". */
function formatCvDate(date: string | null): string {
  if (!date) return 'Present';
  const [year, month] = date.split('-');
  const name = month ? MONTHS[Number(month) - 1] : undefined;
  return name ? `${name} ${year}` : date;
}

/** Displays a profile URL without scheme or "www.", with its percent-encoded ñ decoded. */
const profileText = (href: string) => decodeURI(href).replace(/^https?:\/\/(www\.)?/, '');

const bulletList = (items: string[]) => (items.length ? `<ul>${items.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>` : '');

const experienceHtml = (cv: Cv) =>
  cv.experience
    .map(
      (job) =>
        `<div class="entry"><div class="entry-head"><span>${escapeHtml(job.role)} | ${escapeHtml(job.company)}</span>` +
        `<span>${formatCvDate(job.start)} – ${formatCvDate(job.end)}</span></div>` +
        (job.summary ? `<p class="role-summary">${escapeHtml(job.summary)}</p>` : '') +
        bulletList(job.highlights) +
        (job.groups ?? []).map((group) => `<div class="group-head">${escapeHtml(group.heading)}</div>${bulletList(group.highlights)}`).join('') +
        '</div>',
    )
    .join('');

const skillsHtml = (cv: Cv) =>
  cv.skills.map((group) => `<dt>${escapeHtml(group.group)}</dt><dd>${group.items.map(escapeHtml).join(', ')}</dd>`).join('');

const educationHtml = (cv: Cv) =>
  cv.education
    .map(
      (entry) =>
        `<div class="entry"><div class="entry-head"><span>${escapeHtml(entry.degree)} | ${escapeHtml(entry.institution)}</span>` +
        `<span>${escapeHtml(entry.year)}</span></div>` +
        (entry.details ? `<p><strong>${escapeHtml(entry.details.label)}</strong> ${escapeHtml(entry.details.text)}</p>` : '') +
        '</div>',
    )
    .join('');

// A print palette, not the site's theme: the headings use the site's accent (#0b5cad, globals.css),
// the text and muted greys are darker or lighter than on screen to read well on paper.
const STYLE = `
@page { size: A4; margin: 14mm 16mm; }
* { box-sizing: border-box; }
body { font-family: Inter, "Segoe UI", Arial, sans-serif; color: #1f2328; font-size: 9.6pt; line-height: 1.38; margin: 0; }
h1 { font-size: 20pt; margin: 0; letter-spacing: -0.01em; }
.headline { font-size: 10.6pt; color: #0b5cad; margin: 2px 0 4px; font-weight: 600; }
.contact { color: #57606a; font-size: 9pt; }
.contact a { color: #57606a; text-decoration: none; }
h2 { font-size: 10pt; text-transform: uppercase; letter-spacing: 0.08em; color: #0b5cad; border-bottom: 1px solid #d0d7de; padding-bottom: 2px; margin: 12px 0 6px; }
p { margin: 0 0 5px; }
.entry { margin-bottom: 7px; break-inside: avoid; }
.entry-head { display: flex; justify-content: space-between; font-weight: 600; }
.entry-head span:last-child { font-weight: 400; color: #57606a; white-space: nowrap; }
ul { margin: 2px 0 0 15px; padding: 0; }
li { margin-bottom: 2px; }
.role-summary { margin: 1px 0 2px; }
.group-head { font-weight: 600; color: #57606a; margin-top: 3px; }
.skills { display: grid; grid-template-columns: 11.5em 1fr; gap: 2px 10px; }
.skills dt { font-weight: 600; }
.skills dd { margin: 0; }
footer { margin-top: 10px; color: #8c959f; font-size: 7.5pt; }
`;

/**
 * The CV as a standalone HTML page. `siteUrl`, when given, is linked next to the email. The page's
 * MDX body (the site's summary) is not printed: the PDF goes straight to the experience.
 */
export function renderCvHtml(cv: Cv, siteUrl?: string): string {
  const site = siteUrl
    ? ` | <a href="${escapeHtml(siteUrl)}">${escapeHtml(siteUrl.replace(/^https?:\/\//, ''))}</a>`
    : '';
  const profiles = [LINKEDIN_PROFILE, GITHUB_PROFILE]
    .map((profile) => `<a href="${escapeHtml(profile.href)}">${escapeHtml(profileText(profile.href))}</a>`)
    .join(' | ');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${escapeHtml(cv.name)} CV</title><style>${STYLE}</style></head><body>
<header>
<h1>${escapeHtml(cv.name)}</h1>
<div class="headline">${escapeHtml(cv.headline)}</div>
<div class="contact">${escapeHtml(cv.location)} | <a href="mailto:${escapeHtml(cv.publicEmail)}">${escapeHtml(cv.publicEmail)}</a>${site}</div>
<div class="contact">${profiles}</div>
</header>
<h2>Experience</h2>${experienceHtml(cv)}
<h2>Technical Skills</h2><dl class="skills">${skillsHtml(cv)}</dl>
<h2>Education</h2>${educationHtml(cv)}
<footer>CV version ${escapeHtml(cv.pdfVersion)}</footer>
</body></html>`;
}

/** The number of pages in a PDF: its `/Type /Page` objects (not `/Pages`, the page tree). */
export const countPdfPages = (pdf: Buffer) => pdf.toString('latin1').match(/\/Type\s*\/Page\b(?!s)/g)?.length ?? 0;

/**
 * Prints `html` to `outFile` (A4, the page's own margins), creating its folder. Returns the page
 * count, which the caller checks against CV_MAX_PAGES, so it need not read the file back itself.
 */
export async function printHtmlToPdf(html: string, outFile: string): Promise<number> {
  mkdirSync(path.dirname(outFile), { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: outFile, format: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally {
    await browser.close();
  }
  return countPdfPages(readFileSync(outFile));
}
