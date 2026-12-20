import type { Metadata } from "next";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/button-styles";
import { ContactLink } from "@/components/ContactLink";
import { CvDownloadLink } from "@/components/CvDownloadLink";
import { ExternalLinkList } from "@/components/ExternalLinkList";
import { JsonLd } from "@/components/JsonLd";
import { ProjectCard } from "@/components/ProjectCard";
import { getCv, getFeaturedProjects, getPage } from "@/server/content";
import { buildJsonLdGraph, buildProfilePageJsonLd, buildWebsiteJsonLd } from "@/server/seo/jsonLd";
import { getSiteUrl } from "@/server/site-url";
import { OWNER_PROFILES } from "@/shared/profile-links";
import { getPersonJsonLd, getPageMetadata } from "./_seo/page-seo";
import { buildDefaultTitle } from "./_seo/metadata";

const PATH = "/";

// The home title is written in content/pages/home.mdx, because it carries the name the way people search for it.
export async function generateMetadata(): Promise<Metadata> {
  const [cv, home] = await Promise.all([getCv(), getPage("home")]);
  return getPageMetadata({
    path: PATH,
    title: { absolute: home.title ?? buildDefaultTitle(cv) },
    description: home.oneLiner,
  });
}

// Home (FR-002): the one-liner, the 1 to 3 featured projects, "Contact me", "Download CV" and the profiles.
// Everything sits above the fold at 1366x768 (V1).
export default async function Home() {
  const [cv, home, featured, person] = await Promise.all([
    getCv(),
    getPage("home"),
    getFeaturedProjects(),
    getPersonJsonLd(),
  ]);
  const siteUrl = getSiteUrl();

  return (
    <div className="flex flex-col gap-8">
      <JsonLd data={buildJsonLdGraph(buildWebsiteJsonLd(cv.name, siteUrl), buildProfilePageJsonLd(person, siteUrl, PATH))} />
      <section className="flex flex-col gap-4">
        <h1 className="text-3xl font-bold sm:text-4xl">{cv.name}</h1>
        <p data-testid="one-liner" className="max-w-2xl text-lg text-muted">
          {home.oneLiner}
        </p>
        <div className="flex flex-wrap gap-3">
          <ContactLink className={PRIMARY_BUTTON} />
          <CvDownloadLink className={SECONDARY_BUTTON} />
          <ExternalLinkList links={OWNER_PROFILES} label="Profiles" className="flex gap-4 self-center" />
        </div>
      </section>

      <section aria-labelledby="featured-heading" className="flex flex-col gap-4">
        <h2 id="featured-heading" className="text-xl font-semibold">
          Featured projects
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {featured.map((project) => (
            <ProjectCard key={project.slug} project={project} headingLevel={3} />
          ))}
        </div>
      </section>
    </div>
  );
}
