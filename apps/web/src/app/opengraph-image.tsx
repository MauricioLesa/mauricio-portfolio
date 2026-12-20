import { ImageResponse } from 'next/og';
import { getCv } from '@/server/content';
import { OG_IMAGE } from './_seo/metadata';

// Rendered once at build time with next/og's bundled font, so nothing is fetched.

export const alt = OG_IMAGE.alt;
export const size = { width: OG_IMAGE.width, height: OG_IMAGE.height };
export const contentType = 'image/png';

// The dark theme in globals.css (CSS variables can't reach the image renderer); keep them in step.
const COLORS = {
  background: '#0f1115', // --background
  foreground: '#ececec', // --foreground
  muted: '#b4b4b4', // --muted
  accent: '#7cb7ff', // --accent
};
/** What the site offers, under the name: the image's own caption, not page copy. */
const TAGLINE = 'Portfolio · Case studies · AI assistant';

/** Renders the link-preview PNG: the name, headline and tagline in the dark-theme colours. */
export default async function OpenGraphImage() {
  const cv = await getCv();
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: '0 96px',
          background: COLORS.background,
          borderLeft: `24px solid ${COLORS.accent}`,
        }}
      >
        <div style={{ fontSize: 80, color: COLORS.foreground, lineHeight: 1.1 }}>{cv.name}</div>
        <div style={{ marginTop: 32, fontSize: 40, color: COLORS.muted, lineHeight: 1.3 }}>{cv.headline}</div>
        <div style={{ marginTop: 64, fontSize: 32, color: COLORS.accent }}>{TAGLINE}</div>
      </div>
    ),
    size,
  );
}
