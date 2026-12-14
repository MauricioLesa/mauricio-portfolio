import { expect, test } from '@playwright/test';
import { getPublicEmail } from '../../src/server/content';
import { TESTING_DEPLOYED_SITE } from './helpers/servers';

// The offline demo answer ends like an answer about something not on the CV: it gives the public
// email, and the chat shows it as a mailto link.
test.describe('AI assistant', () => {
  test.skip(TESTING_DEPLOYED_SITE, 'A deployed site answers with the real model, which costs money.');

  test('shows the public email in an answer as a mailto link', async ({ page }) => {
    const email = await getPublicEmail();
    await page.goto('/assistant');
    await page.getByLabel('Your question').fill('Has Mauricio built anything with Elixir?');
    await page.getByRole('button', { name: 'Ask' }).click();

    const answer = page.getByRole('listitem').filter({ hasText: 'You: Has Mauricio built anything with Elixir?' });
    const emailLink = answer.getByRole('link', { name: email });
    await expect(emailLink).toHaveAttribute('href', `mailto:${email}`);
  });
});
