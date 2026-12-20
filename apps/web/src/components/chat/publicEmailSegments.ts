import { matchEmails } from '@/shared/contact-patterns';

export type AnswerSegment = { kind: 'text' | 'email'; value: string };

/**
 * Splits an answer into plain text and copies of the public email, the only part the chat links.
 * Nothing else is parsed, so markup the model writes stays text that React escapes.
 */
export function splitOnPublicEmail(answer: string, publicEmail: string): AnswerSegment[] {
  const segments: AnswerSegment[] = [];
  let textStart = 0;
  // Whole addresses only, with the site's one email grammar: "xme@site.dev" is another address.
  for (const match of matchEmails(answer)) {
    if (match[0].toLowerCase() !== publicEmail.toLowerCase()) continue;
    if (match.index > textStart) segments.push({ kind: 'text', value: answer.slice(textStart, match.index) });
    segments.push({ kind: 'email', value: match[0] });
    textStart = match.index + match[0].length;
  }
  if (textStart < answer.length) segments.push({ kind: 'text', value: answer.slice(textStart) });
  return segments;
}
