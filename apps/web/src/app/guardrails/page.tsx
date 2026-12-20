import type { Metadata } from "next";
import { Mdx } from "@/components/Mdx";
import { getPage } from "@/server/content";
import type { GUARDRAIL_CATEGORY_IDS } from "@/server/content/schemas";
import { getPageMetadata } from "../_seo/page-seo";

export function generateMetadata(): Promise<Metadata> {
  return getPageMetadata({
    path: "/guardrails",
    title: "Guardrails",
    description:
      "What the AI assistant on this site refuses to do, and why: off-topic requests, its own instructions, private contact data and invented claims.",
  });
}

// Typed by the schema's ids so a new category fails the typecheck until it has a heading.
const CATEGORY_HEADINGS: Record<(typeof GUARDRAIL_CATEGORY_IDS)[number], string> = {
  "off-topic": "Off-topic requests",
  "system-prompt": "System prompt disclosure",
  "contact-data": "Personal contact data",
  "unsupported-claim": "Unsupported claims",
};

// Guardrails (US4, FR-022): what the assistant refuses, why, and an example exchange for each.
export default async function GuardrailsPage() {
  const guardrails = await getPage("guardrails");

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3">
        <h1 className="text-3xl font-bold">Guardrails</h1>
        <div data-testid="guardrails-intro" className="max-w-2xl text-lg text-muted">
          <Mdx source={guardrails.body} />
        </div>
      </header>

      {guardrails.categories.map((category) => {
        const headingId = `guardrail-${category.id}`;
        return (
          <section key={category.id} aria-labelledby={headingId} className="flex flex-col gap-3">
            <h2 id={headingId} className="text-xl font-semibold">
              {CATEGORY_HEADINGS[category.id]}
            </h2>
            <p data-testid="guardrail-reason" className="max-w-3xl">
              {category.reason}
            </p>
            {category.examples.map((example) => (
              <figure
                key={example.prompt}
                className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-4 text-sm"
              >
                <figcaption className="font-semibold">Example exchange</figcaption>
                <dl className="flex flex-col gap-2">
                  <dt className="font-semibold">Visitor asks</dt>
                  {/* <q> adds the quotation marks with CSS, so the test hooks hold only the content text. */}
                  <dd className="text-muted">
                    <q data-testid="example-prompt">{example.prompt}</q>
                  </dd>
                  <dt className="font-semibold">Assistant answers</dt>
                  <dd className="text-muted">
                    <q data-testid="example-response">{example.response}</q>
                  </dd>
                </dl>
              </figure>
            ))}
          </section>
        );
      })}
    </div>
  );
}
