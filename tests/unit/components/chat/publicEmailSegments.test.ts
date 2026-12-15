import { describe, expect, it } from 'vitest';
import { splitOnPublicEmail } from '@/components/chat/publicEmailSegments';

const EMAIL = 'me@site.dev';

describe('splitOnPublicEmail', () => {
  it('marks each copy of the public email, as written, and keeps the text around it', () => {
    expect(splitOnPublicEmail('Ask him at Me@Site.dev. Or me@site.dev!', EMAIL)).toEqual([
      { kind: 'text', value: 'Ask him at ' },
      { kind: 'email', value: 'Me@Site.dev' },
      { kind: 'text', value: '. Or ' },
      { kind: 'email', value: 'me@site.dev' },
      { kind: 'text', value: '!' },
    ]);
  });

  it('returns text without the email as one text segment', () => {
    expect(splitOnPublicEmail('No email here.', EMAIL)).toEqual([{ kind: 'text', value: 'No email here.' }]);
    expect(splitOnPublicEmail('', EMAIL)).toEqual([]);
  });

  it.each(['other@site.dev', 'xme@site.dev', 'me@site.devs', 'me@site.dev.evil.com', 'me@sitexdev'])(
    'does not link %s, which is not exactly the public email',
    (other) => {
      expect(splitOnPublicEmail(`write to ${other} today`, EMAIL)).toEqual([
        { kind: 'text', value: `write to ${other} today` },
      ]);
    },
  );

  it('treats injected HTML as text', () => {
    const answer = '<a href="javascript:alert(1)">me@site.dev</a>';
    expect(splitOnPublicEmail(answer, EMAIL)).toEqual([
      { kind: 'text', value: '<a href="javascript:alert(1)">' },
      { kind: 'email', value: 'me@site.dev' },
      { kind: 'text', value: '</a>' },
    ]);
  });

  it('links nothing when there is no public email', () => {
    expect(splitOnPublicEmail('me@site.dev', '')).toEqual([{ kind: 'text', value: 'me@site.dev' }]);
  });
});
