import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ErrorPage from '@/app/error';

// T030: the error boundary's fallback. No route throws on purpose, so it's rendered directly here;
// the not-found page is covered end to end in tests/e2e/not-found.spec.ts.
describe('error page', () => {
  const html = renderToStaticMarkup(
    createElement(ErrorPage, { error: new Error('secret detail from the server'), retry: () => {} }),
  );

  it('has a heading, an announced message, a retry button and a link home', () => {
    expect(html).toContain('<h1');
    expect(html).toMatch(/<p role="alert">[^<]+<\/p>/);
    expect(html).toMatch(/<button type="button"[^>]*>Try again<\/button>/);
    expect(html).toContain('<a href="/">Go to the home page</a>');
  });

  it("doesn't show the error's details", () => {
    expect(html).not.toContain('secret detail');
  });
});
