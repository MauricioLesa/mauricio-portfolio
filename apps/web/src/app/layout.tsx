import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { ExternalLinkList } from "@/components/ExternalLinkList";
import { Nav } from "@/components/Nav";
import { getConfig } from "@/server/config";
import { getCv, getPublicEmail } from "@/server/content";
import { getSiteUrl } from "@/server/site-url";
import { FOOTER_LINKS } from "@/shared/profile-links";
import { buildRootMetadata } from "./_seo/metadata";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

// Not preloaded: only inline code uses it (some MDX pages, the evals model id, chat traces), so a
// preload on every page fetched a font most pages never render.
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  preload: false,
});

export async function generateMetadata(): Promise<Metadata> {
  const cv = await getCv();
  return buildRootMetadata({
    cv,
    siteUrl: getSiteUrl(),
    googleSiteVerification: getConfig().NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION,
  });
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [cv, email] = await Promise.all([getCv(), getPublicEmail()]);

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col font-sans">
        <a
          href="#main"
          className="sr-only rounded bg-accent px-3 py-2 text-accent-contrast focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-20"
        >
          Skip to content
        </a>

        <header className="border-b border-border">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
            <Link href="/" className="font-semibold text-foreground no-underline">
              {cv.name}
            </Link>
            <Nav />
          </div>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 focus:outline-none">
          {children}
        </main>

        <footer className="border-t border-border">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 text-sm text-muted">
            <p>
              Contact: <a href={`mailto:${email}`}>{email}</a>
            </p>
            <ExternalLinkList
              links={FOOTER_LINKS}
              label="Profiles and source code"
              className="flex flex-wrap gap-x-4 gap-y-1"
            />
          </div>
        </footer>
      </body>
    </html>
  );
}
