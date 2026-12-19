import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, deflateRawSync } from 'node:zlib';
import { enforceConfirmedGuardrail, parseJsonObject } from '../lib/llm.js';
import { deterministicAudit, extractTimelineConstraintsFallback } from '../lib/audit.js';
import { maskPII } from '../lib/pii.js';
import { extractTextFromFile } from '../lib/extract.js';
import { scanContradictions } from '../lib/threads.js';
import { signupUser, loginUser } from '../lib/auth.js';

function makeMinimalZipDocx(xmlContent) {
  const nameBuf = Buffer.from('word/document.xml', 'utf8');
  const raw = Buffer.from(xmlContent, 'utf8');
  const comp = deflateRawSync(raw);
  const header = Buffer.alloc(30 + nameBuf.length);
  header.writeUInt32LE(0x04034b50, 0); // local file header sig
  header.writeUInt16LE(20, 4);         // version
  header.writeUInt16LE(0, 6);          // flags
  header.writeUInt16LE(8, 8);          // deflate
  header.writeUInt32LE(comp.length, 18);
  header.writeUInt32LE(raw.length, 22);
  header.writeUInt16LE(nameBuf.length, 26);
  header.writeUInt16LE(0, 28);
  nameBuf.copy(header, 30);
  return Buffer.concat([header, comp]);
}

function makePdfBuffer(textLine, { compress = false } = {}) {
  const content = `BT /F1 12 Tf 72 720 Td (${textLine}) Tj ET`;
  const raw = Buffer.from(content, 'latin1');
  const streamBuf = compress ? deflateSync(raw) : raw;
  const dict = compress
    ? `<< /Length ${streamBuf.length} /Filter /FlateDecode >>`
    : `<< /Length ${streamBuf.length} >>`;
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n2 0 obj ${dict}\nstream\n`, 'latin1'),
    streamBuf,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
  ]);
}

test('enforceConfirmedGuardrail blocks vague qualifiers & ungrounded Timeline & Constraints', () => {
  const input = [
    { pillar: 'Timeline & Constraints', status: 'Confirmed', source_quote: 'Budget is flexible' },
    { pillar: 'Timeline & Constraints', status: 'Confirmed', source_quote: 'ASAP launch' },
    { pillar: 'Timeline & Constraints', status: 'Confirmed', source_quote: 'by next Friday' },
    { pillar: 'Deliverable Artifact', status: 'Confirmed', source_quote: 'modern website' },
    { pillar: 'Timeline & Constraints', status: 'Confirmed', source_quote: 'Target launch is Dec 20 (budget ₹35,000)' },
    { pillar: 'Timeline & Constraints', status: 'Confirmed', source_quote: '2 weeks delivery' },
    { pillar: 'Functional Scope', status: 'Confirmed', source_quote: 'online payment checkout' },
  ];
  const out = enforceConfirmedGuardrail(input);
  assert.equal(out[0].status, 'Unclear');
  assert.match(out[0].note, /vague qualifier/i);
  assert.equal(out[1].status, 'Unclear');
  assert.equal(out[2].status, 'Unclear');
  assert.match(out[2].note, /explicit date, duration, or numeric budget/i);
  assert.equal(out[3].status, 'Unclear');
  assert.equal(out[4].status, 'Confirmed');
  assert.equal(out[5].status, 'Confirmed');
  assert.equal(out[6].status, 'Confirmed');
});

test('deterministicAudit extracts explicit dates and INR/USD budgets while blocking flexible budget', () => {
  const out = deterministicAudit('Target launch is Dec 20 (budget ₹35,000).');
  const tcConfirmed = out.items.filter((i) => i.pillar === 'Timeline & Constraints' && i.status === 'Confirmed');
  assert.ok(tcConfirmed.some((i) => i.source_quote === 'Dec 20'), JSON.stringify(tcConfirmed));
  assert.ok(tcConfirmed.some((i) => i.source_quote === '₹35,000'), JSON.stringify(tcConfirmed));

  const vagueOut = deterministicAudit('Budget is flexible. Launch ASAP maybe next month.');
  const vagueConfirmed = vagueOut.items.filter((i) => i.pillar === 'Timeline & Constraints' && i.status === 'Confirmed');
  assert.equal(vagueConfirmed.length, 0, JSON.stringify(vagueConfirmed));
  const vagueUnclear = vagueOut.items.filter((i) => i.pillar === 'Timeline & Constraints' && i.status === 'Unclear');
  assert.ok(vagueUnclear.length >= 2, JSON.stringify(vagueUnclear));

  const multi = extractTimelineConstraintsFallback(
    'Options: Rs. 35000, INR 35k, ₹1.5L, $2,500, USD 500, 35k INR. Dates: 20 Dec, 20/12/2026, 2026-12-20, 10 days, 3 months.'
  );
  const confirmedQuotes = multi.filter((i) => i.status === 'Confirmed').map((i) => i.source_quote);
  for (const expected of ['Rs. 35000', 'INR 35k', '₹1.5L', '$2,500', 'USD 500', '35k INR', '20 Dec', '20/12/2026', '2026-12-20', '10 days', '3 months']) {
    assert.ok(confirmedQuotes.some((q) => q.toLowerCase() === expected.toLowerCase()), `Missing ${expected} in ${JSON.stringify(confirmedQuotes)}`);
  }
});

test('maskPII preserves explicit calendar dates while masking emails, phones & URLs', () => {
  const masked = maskPII('Target: 2026-12-20 or 20/12/2026. Contact john@example.com, +91 98765 43210, 98765-43210, https://x.com');
  assert.ok(masked.includes('2026-12-20'), masked);
  assert.ok(masked.includes('20/12/2026'), masked);
  assert.ok(masked.includes('[EMAIL]'), masked);
  assert.ok(masked.includes('[URL]'), masked);
  assert.ok(!masked.includes('98765 43210'), masked);
  assert.ok(!masked.includes('98765-43210'), masked);
});

test('extractTextFromFile parses PDF (plain & FlateDecode), DOCX, JSON, and flags OCR-needed files', () => {
  const pdfPlain = extractTextFromFile({
    filename: 'brief.pdf',
    mimeType: 'application/pdf',
    buffer: makePdfBuffer('Bakery website budget Rs. 35000 contact john@test.com'),
  });
  assert.equal(pdfPlain.ok, true);
  assert.equal(pdfPlain.needs_ocr, false);
  assert.ok(pdfPlain.text.includes('Bakery website budget Rs. 35000'), pdfPlain.text);
  assert.ok(pdfPlain.text.includes('[EMAIL]'), pdfPlain.text);

  const pdfComp = extractTextFromFile({
    filename: 'compressed.pdf',
    mimeType: 'application/pdf',
    buffer: makePdfBuffer('Target launch Dec 20 budget $2500', { compress: true }),
  });
  assert.equal(pdfComp.ok, true);
  assert.equal(pdfComp.needs_ocr, false);
  assert.ok(pdfComp.text.includes('Target launch Dec 20 budget $2500'), pdfComp.text);

  const docx = extractTextFromFile({
    filename: 'scope.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: makeMinimalZipDocx('<w:document><w:body><w:p><w:r><w:t>Need 5-page clinic site in 2 weeks</w:t></w:r></w:p></w:body></w:document>'),
  });
  assert.equal(docx.ok, true);
  assert.equal(docx.needs_ocr, false);
  assert.ok(docx.text.includes('Need 5-page clinic site in 2 weeks'), docx.text);

  const emptyPdf = extractTextFromFile({
    filename: 'scan.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF', 'latin1'),
  });
  assert.equal(emptyPdf.ok, true);
  assert.equal(emptyPdf.needs_ocr, true);
  assert.equal(emptyPdf.text, '');

  const png = extractTextFromFile({ filename: 'chat.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71]) });
  assert.equal(png.ok, true);
  assert.equal(png.needs_ocr, true);
});

test('Backend hardening: corrupt DOCX never throws, Budget case-insensitive contradiction, JSON recovery, password cap', () => {
  // 1. Corrupt DOCX deflate stream must return needs_ocr gracefully instead of throwing 500
  const nameBuf = Buffer.from('word/document.xml', 'utf8');
  const badDeflate = Buffer.from([0xff, 0xff, 0x00, 0x01, 0x02, 0x03]);
  const hdr = Buffer.alloc(30 + nameBuf.length);
  hdr.writeUInt32LE(0x04034b50, 0);
  hdr.writeUInt16LE(8, 8);
  hdr.writeUInt32LE(badDeflate.length, 18);
  hdr.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(hdr, 30);
  const corruptRes = extractTextFromFile({
    filename: 'corrupt.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.concat([hdr, badDeflate]),
  });
  assert.equal(corruptRes.ok, true);
  assert.equal(corruptRes.needs_ocr, true);
  assert.equal(corruptRes.text, '');

  // 2. Capitalized "Budget is ₹35,000" vs "Budget is ₹55,000" must trigger budget contradiction
  const conflicts = scanContradictions(['Budget is ₹35,000', 'Budget is ₹55,000']);
  assert.ok(conflicts.some((c) => c.key === 'budget'), `Expected budget conflict, got ${JSON.stringify(conflicts)}`);

  // 3. parseJsonObject recovers JSON wrapped in markdown fences or extra prose
  assert.deepEqual(parseJsonObject('Sure, here is the JSON:\n```json\n{"items":[{"pillar":"Scope"}]}\n```\nDone.'), {
    items: [{ pillar: 'Scope' }],
  });
  assert.throws(() => parseJsonObject('No json here at all'));

  // 4. Oversized passwords rejected immediately without stalling scryptSync
  const hugePass = 'x'.repeat(250);
  const signBad = signupUser({ name: 'Test', email: 'hugepass@test.io', password: hugePass });
  assert.equal(signBad.ok, false);
  assert.equal(signBad.status, 400);
  const loginBad = loginUser({ email: 'demo@briefready.app', password: hugePass });
  assert.equal(loginBad.ok, false);
  assert.equal(loginBad.status, 401);
});
