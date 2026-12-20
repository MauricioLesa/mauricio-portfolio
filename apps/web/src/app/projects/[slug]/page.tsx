import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { Mdx } from "@/components/Mdx";
import { getProject, getProjectSlugs } from "@/server/content";
import { NAV_ITEMS } from "@/components/nav-items";
import { buildCaseStudyGraph } from "@/server/seo/jsonLd";
import { getSiteUrl } from "@/server/site-url";
import { caseStudyHref } from "@/shared/paths";
import { getPersonJsonLd, getPageMetadata } from "../../_seo/page-seo";

// Every case study is prerendered at build time, and src/proxy.ts answers unknown slugs with a 404
// before they reach this page (with Cache Components on, `dynamicParams` isn't available). The
// notFound() below is only a fallback. The page reads `params` outside <Suspense>, which makes its
// shell URL-specific, so it opts out of instant-navigation validation: each known slug is still a
// fully prerendered page, so navigating to a case study stays fast.
export const instant = false;

/** Home, then Projects, with their menu labels. */
const BREADCRUMB_PARENTS = NAV_ITEMS.filter((item) => item.href === "/" || item.href === "/projects").map((item) => ({
  name: item.label,
  path: item.href,
}));

export async function generateStaticParams() {
  const slugs = await getProjectSlugs();
  return slugs.map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/projects/[slug]">): Promise<Metadata> {
  const project = await getProject((await params).slug);
  if (!project) return {};
  return getPageMetadata({
    path: caseStudyHref(project.slug),
    title: project.title,
    description: project.summary,
    publishedTime: project.publishedAt,
  });
}

// A case study (FR-004). The body's H2 sections (Problem, Architecture, Trade-offs, Results) are
// checked by content:check (T025); this page renders them as written.
export default async function CaseStudyPage({ params }: PageProps<"/projects/[slug]">) {
  const project = await getProject((await params).slug);
  if (!project) notFound();
  const structuredData = buildCaseStudyGraph(
    project,
    await getPersonJsonLd(),
    getSiteUrl(),
    caseStudyHref(project.slug),
    BREADCRUMB_PARENTS,
  );

  return (
    <article className="flex flex-col gap-6">
      <JsonLd data={structuredData} />
      <p>
        <Link href="/projects">← All projects</Link>
      </p>

      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-bold">{project.title}</h1>
        <p className="text-lg text-muted">{project.summary}</p>
        <ul aria-label="Tech stack" className="flex flex-wrap gap-2">
          {project.stack.map((tech) => (
            <li key={tech} className="rounded border border-border px-3 py-1 text-sm">
              {tech}
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted">
          Published <time dateTime={project.publishedAt}>{project.publishedAt}</time>
        </p>
      </header>

      {project.images?.map((image) => (
        // Frontmatter images have no known dimensions, so next/image (which needs them) doesn't fit.
        // eslint-disable-next-line @next/next/no-img-element
        <img key={image.src} src={image.src} alt={image.alt} className="rounded border border-border" />
      ))}

      <Mdx source={project.body} />
    </article>
  );
}
