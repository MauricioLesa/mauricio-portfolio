import { inflateSync } from 'node:zlib';

// Just enough PDF reading to check what a Chromium PDF says, without a PDF library dependency.

const fromHex = (value: string) => parseInt(value, 16);

/** A font's ToUnicode CMap as glyph ID → character (its bfchar and bfrange entries). */
function glyphMap(cmap: string): Map<number, string> {
  const glyphs = new Map<number, string>();
  for (const [, block = ''] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const [, glyph = '', unicode = ''] of block.matchAll(/<(\w{4})>\s*<(\w{4})>/g)) {
      glyphs.set(fromHex(glyph), String.fromCharCode(fromHex(unicode)));
    }
  }
  for (const [, block = ''] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const [, first = '', last = '', unicode = ''] of block.matchAll(/<(\w{4})>\s*<(\w{4})>\s*<(\w{4})>/g)) {
      for (let glyph = fromHex(first); glyph <= fromHex(last); glyph++) {
        glyphs.set(glyph, String.fromCharCode(fromHex(unicode) + glyph - fromHex(first)));
      }
    }
  }
  return glyphs;
}

/**
 * The text a Chromium PDF draws, decoded once per embedded font: content streams are deflated and
 * draw 2-byte glyph IDs, which each font's ToUnicode map turns back into characters. Decoding every
 * string with every map is cruder than following each `Tf`, but a line set in one font comes out
 * whole in that font's decoding, which is all a test needs.
 */
export function pdfTextPerFont(pdf: Buffer): string[] {
  const streams = [...pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].flatMap(
    ([, data = '']) => {
      try {
        return [inflateSync(Buffer.from(data, 'latin1')).toString('latin1')];
      } catch {
        return []; // not deflated (font files, images)
      }
    },
  );
  const drawn = streams
    .filter((s) => / T[jJ]\b/.test(s))
    .flatMap((s) => [...s.matchAll(/<([0-9A-Fa-f]+)>/g)].map(([, codes = '']) => codes));
  return streams
    .filter((s) => s.includes('begincmap'))
    .map(glyphMap)
    .map((glyphs) =>
      drawn.map((codes) => (codes.match(/.{4}/g) ?? []).map((glyph) => glyphs.get(fromHex(glyph)) ?? '�').join('')).join(''),
    );
}
