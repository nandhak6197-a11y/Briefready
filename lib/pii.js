/**
 * BriefReady — client-side PII masking (runs BEFORE any hosted model call).
 * Deterministic regex redaction. Known limitation (disclosed in UI):
 * unstructured personal names are not detected.
 */

const PATTERNS = [
  { re: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, mask: '[EMAIL]' },
  { re: /(?:\+?\d[\d\s().-]{7,}\d)/g, mask: '[PHONE]' },
  { re: /\bhttps?:\/\/[^\s]+/g, mask: '[URL]' },
  { re: /\b\d{1,4}[\/\-.]\d{1,4}[\/\-.]\d{2,4}\b/g, mask: '[DATE?]' },
];

function maskPII(text) {
  let out = String(text ?? '');
  for (const p of PATTERNS) {
    out = out.replace(p.re, p.mask);
  }
  return out;
}

export { maskPII };