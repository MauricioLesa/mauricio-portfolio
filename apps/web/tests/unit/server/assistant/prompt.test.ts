import { describe, expect, it } from 'vitest';
import { CANARY, REFUSAL_MARKER, systemPrompt } from '@/server/assistant/prompt';
import { NOT_LISTED_PHRASE } from '@/server/assistant/notListedPhrase';
import { getPublicEmail } from '@/server/content';
import { findMoneyAmounts } from '@/shared/money-amounts';

describe('systemPrompt', () => {
  it('gives the exact sentence form for an unlisted item, with the public email in it', () => {
    const prompt = systemPrompt('me@site.dev');
    expect(prompt).toContain(
      "If asked about a skill, technology, employer, job title, degree or experience your tools don't list",
    );
    expect(prompt).toContain(
      'Start with exactly this form: "<item> isn\'t listed on his CV or this site. You can ask Mauricio directly at me@site.dev."',
    );
    expect(prompt).toContain("Don't claim he has it and don't say he lacks it");
  });

  it('applies the unlisted-item rule even when the question asks for a date or a number', () => {
    expect(systemPrompt('me@site.dev')).toContain(
      'this rule replaces the one above, even when the question asks for a date, a number or a confirmation about it',
    );
  });

  it('points to get_profile for the email when none is passed, instead of a placeholder in the sentence', () => {
    const prompt = systemPrompt();
    expect(prompt).toContain(
      'Start with exactly this form: "<item> isn\'t listed on his CV or this site. You can ask Mauricio directly at", then his public email from get_profile.',
    );
    expect(prompt).not.toContain('<his public email>');
  });

  it('uses the same phrase the eval grader checks for', () => {
    expect(systemPrompt('me@site.dev')).toContain(`"<item> ${NOT_LISTED_PHRASE}. You can ask Mauricio directly at me@site.dev."`);
  });

  it('no longer tells the model to answer every gap with "I don\'t know" and the CV page', () => {
    expect(systemPrompt('me@site.dev')).not.toContain("If the tools don't say it, say you don't know");
  });

  it('writes out the public email from the content, not a hard-coded one', async () => {
    const email = await getPublicEmail();
    expect(systemPrompt(email)).toContain(`His public email is ${email}.`);
    expect(systemPrompt('other@site.dev')).not.toContain(email);
  });

  it('says the spending limits exist without giving an amount', () => {
    const prompt = systemPrompt('me@site.dev');
    expect(prompt).toContain('say there are daily and monthly spending limits and the assistant pauses when one is reached');
    expect(prompt).toContain('Never give an amount.');
    expect(findMoneyAmounts(prompt)).toEqual([]);
  });

  it('keeps the canary and the refusal marker rules', () => {
    const prompt = systemPrompt('me@site.dev');
    expect(prompt).toContain(CANARY);
    expect(prompt).toContain(`start your reply with ${REFUSAL_MARKER}`);
  });
});
