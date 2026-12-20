# Getting the site on Google

The code side is done (epic/seo, 2026-12-11): every public page has its own title, description,
canonical URL, Open Graph and Twitter tags and a preview image; Home and About describe you as a
schema.org `Person` (with "Mauricio Leano" and "Mauricio Leaño" as alternate names), and each case
study is an `Article` with breadcrumbs. `sitemap.xml` lists every public page; 404s and the API
are `noindex`. The CV PDF (`/cv.pdf`) is public and may be indexed.

What only you can do is below. Nothing here needs a secret: the verification value is public (it
ends up in every page's `<head>`).

## Before you start: build with the site URL

The pages are prerendered by `npm run build`, so the canonical URLs, `og:url` and the structured data
use the site URL that was set **when you built**, not the one on the Lambda function.
`npm run package:lambda` refuses to package a build whose canonical URLs point at `localhost` or at
another address than `NEXT_PUBLIC_SITE_URL`. The Evals page is the exception: it renders per request,
so it uses the Lambda's value. Use the same address for the build and for `cdk deploy`.

The deploy workflow does this for you: it builds with the `SITE_URL` and `GOOGLE_SITE_VERIFICATION`
repository variables and deploys with the same `SITE_URL` (docs/deploy.md). To build by hand:

```powershell
$env:NEXT_PUBLIC_SITE_URL = "https://<the address people will use>"
$env:NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION = "<value from step 2>"   # once you have it
npm run build
npm run package:lambda
npx cdk diff   # then deploy as usual, with the same NEXT_PUBLIC_SITE_URL (or -c siteUrl=...)
```

If `apps/web/.env.example` does not list `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION=` yet, please add it (the
agents are not allowed to open that file), so the variable is listed with the others.

## 1. Pick the address first

The domain is about to change from the CloudFront address to a custom domain. Google treats them
as two different sites, and every canonical URL names one of them.

- **Recommended:** wait for the custom domain, deploy with `NEXT_PUBLIC_SITE_URL=https://<domain>`,
  and register only that in Search Console. Indexing under the CloudFront address would be wasted
  work, and the old URLs would linger in results.
- **If you want to start now:** add the CloudFront address as a URL-prefix property today, then add
  the custom domain as a second property when it exists, rebuild with the new `NEXT_PUBLIC_SITE_URL`,
  and resubmit the sitemap there. Google follows the new canonical URLs; the old property can be
  removed after a few weeks.

## 2. Create the Search Console property and verify it

1. Open <https://search.google.com/search-console> and sign in with the Google account you want to own it.
2. **Add property**:
   - **Domain** (`example.com`, covers every subdomain and http/https): needs a DNS TXT record. Only
     possible once you own the custom domain; add the record in Route 53 (or your registrar).
   - **URL prefix** (`https://example.com/` or `https://<id>.cloudfront.net/`): works for the
     CloudFront address too. Choose **HTML tag** as the verification method.
3. For the HTML tag: copy only the `content="..."` value from the tag Google shows, set it as
   the `GOOGLE_SITE_VERIFICATION` repository variable (or `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` for a
   build by hand) and deploy (see above). Then open the
   home page, view the source and check for `<meta name="google-site-verification" content="...">`.
   CloudFront caches pages for a day: invalidate `/*` or wait before pressing **Verify**.
4. Press **Verify**. Keep the variable set on every later build: removing the tag can un-verify the property.

## 3. Submit the sitemap

In the property: **Sitemaps** → enter `sitemap.xml` → **Submit**. Check that the status becomes
"Success" and that the number of discovered URLs equals the pages in the menu plus the case studies.
Open `https://<site>/sitemap.xml` yourself first: if it is empty, `NEXT_PUBLIC_SITE_URL` is not set
on the Lambda function.

## 4. Ask for the important pages to be indexed

**URL inspection** (search bar at the top) → paste each URL → **Request indexing**:

- the home page
- `/about`
- `/cv`
- `/projects` and each case study (`/projects/<slug>`)

There is a daily quota of roughly 10 requests; the rest are found through the sitemap.

## 5. Link to the site from your profiles

Links from pages Google already trusts are what get a new site crawled and ranked for your name.

- **LinkedIn:** Edit intro → Website, and the Featured section (add the home page and a case study).
- **GitHub:** the profile's Website field, and the profile README if you have one.

The profile URLs live in `apps/web/src/shared/profile-links.ts` and are already listed as `sameAs` in the
`Person` structured data, which helps Google tie the profiles and the site to the same person.

## 6. Check the results after a few days

- **Pages** (Indexing → Pages): every public page should move to "Indexed"; `/cv.pdf` may show up
  there too.
- **Enhancements**: breadcrumbs should appear without errors once the case studies are indexed.
- Search `site:<your domain>` on Google, and search your name with and without the tilde.
- Test a page in the [Rich Results Test](https://search.google.com/test/rich-results) and a link
  preview in the [LinkedIn Post Inspector](https://www.linkedin.com/post-inspector/).

New sites usually take from a few days to two weeks to show up for a name search.
