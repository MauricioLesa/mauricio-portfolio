import { describe, expect, it } from 'vitest';
import { FOOTER_LINKS, GITHUB_PROFILE, LINKEDIN_PROFILE, OWNER_PROFILES, SITE_SOURCE } from '@/shared/profile-links';

describe('profile links', () => {
  it('point at the owner\'s GitHub and LinkedIn profiles, in that order', () => {
    expect(OWNER_PROFILES).toEqual([GITHUB_PROFILE, LINKEDIN_PROFILE]);
    expect(GITHUB_PROFILE.href).toBe('https://github.com/MauricioLesa');
  });

  it('percent-encode the ñ of the LinkedIn profile, so the href is the URL the browser requests', () => {
    expect(LINKEDIN_PROFILE.href).toBe('https://www.linkedin.com/in/mauricio-lea%C3%B1o-salles-094a19326');
    expect(new URL('https://www.linkedin.com/in/mauricio-leaño-salles-094a19326').href).toBe(LINKEDIN_PROFILE.href);
  });

  it('label the repository as the source of this site and list it last in the footer', () => {
    expect(FOOTER_LINKS).toEqual([...OWNER_PROFILES, SITE_SOURCE]);
    expect(SITE_SOURCE).toMatchObject({ href: 'https://github.com/MauricioLesa/mauricio-portfolio', label: 'Source of this site' });
  });

  it('mark the profiles, and only them, as rel="me"; every link is https and noopener', () => {
    for (const link of OWNER_PROFILES) expect(link.rel.split(' ')).toEqual(['me', 'noopener']);
    expect(SITE_SOURCE.rel).toBe('noopener');
    for (const link of FOOTER_LINKS) {
      expect(new URL(link.href).protocol).toBe('https:');
      expect(link.href, 'plain ASCII').toMatch(/^[\x21-\x7e]+$/);
    }
  });
});
