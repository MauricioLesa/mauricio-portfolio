import type { Metadata } from "next";
import { JsonLd } from "@/components/JsonLd";
import { Mdx } from "@/components/Mdx";
import { getPage } from "@/server/content";
import { buildJsonLdGraph, buildProfilePageJsonLd } from "@/server/seo/jsonLd";
import { getSiteUrl } from "@/server/site-url";
import { getPersonJsonLd, getPageMetadata } from "../_seo/page-seo";

const PATH = "/about";

export function generateMetadata(): Promise<Metadata> {
  return getPageMetadata({
    path: PATH,
    title: "About",
    description:
      "My background as a full-stack engineer, the stack I work with (Node.js, TypeScript, React, Next.js, AWS) and what I am learning now.",
  });
}

// About (FR-003): background, the stack and the "Learning now" list.
export default async function About() {
  const [about, person] = await Promise.all([getPage("about"), getPersonJsonLd()]);

  return (
    <div className="flex flex-col gap-8">
      <JsonLd data={buildJsonLdGraph(buildProfilePageJsonLd(person, getSiteUrl(), PATH))} />
      <h1 className="text-3xl font-bold">About</h1>

      <section aria-labelledby="background-heading" className="flex flex-col gap-3">
        <h2 id="background-heading" className="text-xl font-semibold">
          Background
        </h2>
        <Mdx source={about.body} />
      </section>

      <section aria-labelledby="stack-heading" className="flex flex-col gap-3">
        <h2 id="stack-heading" className="text-xl font-semibold">
          Stack
        </h2>
        <ul aria-labelledby="stack-heading" className="flex flex-wrap gap-2">
          {about.stack.map((tech) => (
            <li key={tech} className="rounded border border-border px-3 py-1">
              {tech}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="learning-heading" className="flex flex-col gap-3">
        <h2 id="learning-heading" className="text-xl font-semibold">
          Learning now
        </h2>
        <ul aria-labelledby="learning-heading" className="list-disc space-y-1 pl-6">
          {about.learningNow.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}
