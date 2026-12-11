/** The URL path of a project's case study (src/app/projects/[slug]/page.tsx). */
export function caseStudyHref(slug: string): string {
  return `/projects/${slug}`;
}
