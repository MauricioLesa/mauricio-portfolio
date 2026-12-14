// Emails and phone numbers that must not appear anywhere on the site, except the public email (FR-005).
// Used by content:check (the source files) and the contact e2e test (the served HTML). It lives in
// src/shared so the assistant's output filter (T059/T070) and the eval grader can use the same
// patterns instead of their own copies.

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/**
 * An optional country code and area code, then two groups of digits ("+56 9 1234 5678",
 * "(555) 123-4567", "555-1234"). Dates such as 2026-11-23 don't match.
 */
const PHONE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?|\d{1,4}[\s.-])?\d{3,4}[\s.-]\d{4}\b/;

/** Every distinct email address in the text, as written. */
export function findEmails(text: string): string[] {
  return [...new Set(text.match(new RegExp(EMAIL.source, 'g')) ?? [])];
}

/** Every email address in the text, with its position. */
export function matchEmails(text: string): IterableIterator<RegExpExecArray> {
  return text.matchAll(new RegExp(EMAIL.source, 'g'));
}

/** The first thing in the text that looks like a phone number, or null. */
export function findPhoneNumber(text: string): string | null {
  return text.match(PHONE)?.[0] ?? null;
}
