/**
 * BriefReady — client-side PII masking (runs BEFORE any hosted model call).
 * Deterministic regex redaction + best-effort context-anchored person-name masking.
 * Known limitation (disclosed in UI): unstructured names without context cues may not be caught.
 */

const PATTERNS = [
  { re: /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, mask: '[EMAIL]' },
  { re: /\bhttps?:\/\/[^\s]+/g, mask: '[URL]' },
  // Mask phone numbers while preserving ISO/numeric calendar dates (e.g. 2026-12-20, 20-12-2026, 20/12/2026).
  {
    re: /(?:\+?\d[\d\s().-]{7,}\d)/g,
    mask: (match) => (/^(?:\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4})$/.test(match.trim()) ? match : '[PHONE]'),
  },
];

// Best-effort person-name masking anchored to intro / sign-off / contact phrases
const NAME_CUES = [
  /\b(?:[Mm]y name is|[Ii] am|[Ii]'m|[Tt]his is)\s+([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20})?)\b/g,
  /\b(?:[Rr]egards|[Tt]hanks|[Tt]hank you|[Cc]heers|[Ff]rom|[Ss]igned|[Cc]ontact)\s*[,:\-]?\s*([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20})?)\b/g,
];

function maskPII(text) {
  let out = String(text ?? '');
  for (const p of PATTERNS) {
    out = out.replace(p.re, p.mask);
  }
  for (const re of NAME_CUES) {
    out = out.replace(re, (full, name) => full.replace(name, '[NAME]'));
  }
  return out;
}

export { maskPII };