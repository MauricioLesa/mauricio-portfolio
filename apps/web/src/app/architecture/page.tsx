import type { Metadata } from "next";
import { ArchitectureDiagram } from "@/components/ArchitectureDiagram";
import { Mdx } from "@/components/Mdx";
import { getPage } from "@/server/content";
import { getPageMetadata } from "../_seo/page-seo";

export function generateMetadata(): Promise<Metadata> {
  return getPageMetadata({
    path: "/architecture",
    title: "Architecture",
    description:
      "How this site runs on AWS (CloudFront, Lambda, DynamoDB) with the Anthropic API, and the security, cost and testing practices behind it.",
  });
}

// Architecture (FR-024): the diagram, a written explanation of the same thing, and the good practices.
export default async function ArchitecturePage() {
  const page = await getPage("architecture");

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-3xl font-bold">Architecture</h1>

      <section aria-labelledby="overview-heading" className="flex max-w-3xl flex-col gap-3">
        <h2 id="overview-heading" className="text-xl font-semibold">
          How the site runs
        </h2>
        <ArchitectureDiagram />
        <Mdx source={page.body} />
      </section>

      <section aria-labelledby="practices-heading" className="flex flex-col gap-3">
        <h2 id="practices-heading" className="text-xl font-semibold">
          Good practices
        </h2>
        <dl className="grid gap-4 md:grid-cols-2">
          {page.practices.map((practice) => (
            <div key={practice.name} className="flex flex-col gap-1 rounded-lg border border-border bg-surface p-4">
              <dt className="font-semibold">{practice.name}</dt>
              <dd className="text-sm text-muted">{practice.where}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
