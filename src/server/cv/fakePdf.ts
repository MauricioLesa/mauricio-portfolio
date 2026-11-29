import 'server-only';

// The PDF served by /api/cv/test-fixture in fake mode (T051), so the download flow can be tested
// end to end without S3 or Mauricio's real CV. It is built here rather than read from a file:
// app code may not read files outside the content module (eslint, T004), and nothing goes in
// public/. One page that says it is a test file.

/**
 * A one-page PDF showing `text`. Only for the fixed test string below: the text must be ASCII
 * (offsets are counted in characters) and free of `(`, `)` and `\`, which are not escaped.
 */
function buildTestPdf(text: string): Uint8Array<ArrayBuffer> {
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];

  // The cross-reference table holds each object's byte offset; the text is ASCII, so bytes = chars.
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

export const FAKE_CV_PDF = buildTestPdf('Test CV fixture - not a real CV');
