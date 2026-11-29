import type { Metadata } from "next";
import { Mdx } from "@/components/Mdx";
import { getPage } from "@/server/content";

export const metadata: Metadata = { title: "How I work with AI" };

// How I work with AI (FR-023): the workflow steps in order, then how each is done and how agent code is reviewed.
export default async function HowIWorkWithAiPage() {
  const page = await getPage("how-i-work-with-ai");

  return (
    <div className="flex flex-col gap-8">
      <h1 className="text-3xl font-bold">How I work with AI</h1>

      <section aria-labelledby="workflow-heading" className="flex flex-col gap-3">
        <h2 id="workflow-heading" className="text-xl font-semibold">
          Workflow
        </h2>
        <ol aria-labelledby="workflow-heading" className="flex flex-wrap items-center gap-2">
          {page.steps.map((step, index) => (
            <li key={step} className="flex items-center gap-2">
              <span className="rounded border border-border bg-surface px-3 py-1 font-medium">{step}</span>
              {index < page.steps.length - 1 && (
                <span aria-hidden="true" className="text-muted">
                  ›
                </span>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="approach-heading" className="flex max-w-3xl flex-col gap-3">
        <h2 id="approach-heading" className="text-xl font-semibold">
          How I work
        </h2>
        <Mdx source={page.body} />
      </section>
    </div>
  );
}
