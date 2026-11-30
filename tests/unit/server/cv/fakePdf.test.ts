import { describe, expect, it } from 'vitest';
import { FAKE_CV_PDF } from '@/server/cv/fakePdf';

const text = new TextDecoder().decode(FAKE_CV_PDF);

describe('FAKE_CV_PDF', () => {
  it('is a PDF that says it is a test file', () => {
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text).toContain('(Test CV fixture - not a real CV)');
    expect(text.endsWith('%%EOF\n')).toBe(true);
  });

  it('has a cross-reference table whose offsets point at its objects', () => {
    const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
    expect(text.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [...text.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(5);
    offsets.forEach((offset, i) => expect(text.slice(offset).startsWith(`${i + 1} 0 obj\n`)).toBe(true));
  });
});
