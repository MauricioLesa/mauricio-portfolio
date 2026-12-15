import type { Metadata } from "next";
import { PRIMARY_BUTTON } from "@/components/button-styles";
import { CvDownloadLink } from "@/components/CvDownloadLink";
import { Mdx } from "@/components/Mdx";
import { getCv } from "@/server/content";
import { getPageMetadata } from "../_seo/page-seo";

export async function generateMetadata(): Promise<Metadata> {
  const cv = await getCv();
  return getPageMetadata({
    path: "/cv",
    title: "CV",
    description: `${cv.headline}. Experience, skills and education, with a PDF to download.`,
  });
}

const sectionHeading = "text-xl font-semibold";

/** A role's date range, such as "2020-03 – 2022-12". An `end` of null means a current role. */
function Period({ start, end }: { start: string; end: string | null }) {
  return (
    <p className="text-sm text-muted">
      <time dateTime={start}>{start}</time> – {end ? <time dateTime={end}>{end}</time> : "Present"}
    </p>
  );
}

/** A role's bullets; nothing when there are none. */
function HighlightList({ highlights }: { highlights: string[] }) {
  if (highlights.length === 0) return null;
  return (
    <ul className="mt-1 list-disc space-y-1 pl-6">
      {highlights.map((highlight) => (
        <li key={highlight}>{highlight}</li>
      ))}
    </ul>
  );
}

// The HTML CV (FR-007). It reads no query parameters, so it is fully static and cached like the
// other content pages (analysis C1). "Download CV" links to the public PDF, public/cv.pdf.
export default async function CvPage() {
  const cv = await getCv();

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-bold">{cv.name}</h1>
        <p className="text-lg">{cv.headline}</p>
        <p className="text-muted">{cv.location}</p>
        <div>
          <CvDownloadLink className={PRIMARY_BUTTON} />
        </div>
      </header>

      {cv.body.trim() && (
        <section aria-labelledby="summary-heading" className="flex flex-col gap-3">
          <h2 id="summary-heading" className={sectionHeading}>
            Summary
          </h2>
          <Mdx source={cv.body} />
        </section>
      )}

      <section aria-labelledby="experience-heading" className="flex flex-col gap-4">
        <h2 id="experience-heading" className={sectionHeading}>
          Experience
        </h2>
        {cv.experience.map((job) => (
          <article key={`${job.company}-${job.start}`} className="flex flex-col gap-1">
            <h3 className="font-semibold">
              {job.role}, {job.company}
            </h3>
            <Period start={job.start} end={job.end} />
            {job.summary && <p>{job.summary}</p>}
            <HighlightList highlights={job.highlights} />
            {job.groups?.map((group) => (
              <div key={group.heading} className="mt-1">
                <h4 className="text-sm font-semibold text-muted">{group.heading}</h4>
                <HighlightList highlights={group.highlights} />
              </div>
            ))}
          </article>
        ))}
      </section>

      <section aria-labelledby="skills-heading" className="flex flex-col gap-4">
        <h2 id="skills-heading" className={sectionHeading}>
          Skills
        </h2>
        {cv.skills.map((group) => {
          const headingId = `skills-${group.group.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
          return (
          <div key={group.group} className="flex flex-col gap-2">
            <h3 id={headingId} className="font-semibold">
              {group.group}
            </h3>
            <ul aria-labelledby={headingId} className="flex flex-wrap gap-2">
              {group.items.map((item) => (
                <li key={item} className="rounded border border-border px-3 py-1 text-sm">
                  {item}
                </li>
              ))}
            </ul>
          </div>
          );
        })}
      </section>

      <section aria-labelledby="education-heading" className="flex flex-col gap-3">
        <h2 id="education-heading" className={sectionHeading}>
          Education
        </h2>
        <ul className="space-y-1">
          {cv.education.map((entry) => (
            <li key={`${entry.institution}-${entry.degree}`}>
              {entry.degree}, {entry.institution} ({entry.year})
              {entry.details && (
                <p className="mt-1">
                  <strong>{entry.details.label}</strong> {entry.details.text}
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
