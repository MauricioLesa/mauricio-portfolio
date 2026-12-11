This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Eval results

The Evals page on the deployed site shows the runs recorded in `evals/results/runs.json` (fake mode
never shows them). To add a run before a deploy:

1. Run the evals locally against the real model, with the settings at the top of `evals/run.ts`:
   `npm run eval -- --record`. It runs the whole eval set (`--only` is refused), stops at
   `EVAL_MAX_COST_USD`, and appends one entry to `evals/results/runs.json` only if every case ran
   without a provider error. It refuses the fake model, and checks the results file and git before
   the first paid call. A run below the thresholds is still recorded (and still exits non-zero).
2. Review the diff of `evals/results/runs.json`. Each case keeps only its id, category, pass/fail,
   cost and latency, never the assistant's answer or the grader's reasons.
3. Commit the file and deploy. `gitSha` in the entry is the commit the run was made from.

## The CV PDF

"Download CV" links to `/cv.pdf`, which `npm run cv:pdf` renders from `content/cv.mdx` into
`public/cv.pdf` (gitignored; needs `npx playwright install chromium` once). Run it before
`npm run dev` and the e2e tests. A manual deploy runs `npm run cv:pdf`, `npm run build`,
`npm run package:lambda`, then `npx cdk deploy` in `infra/`; the Deploy workflow does the same.
Details in `docs/deploy.md` ("The CV PDF").

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
