/**
 * BriefReady — Round 3: Multi-thread brief ingestion.
 *
 * The judge question from the Round 1 analysis: "what if the client sends 50
 * WhatsApp messages?" This module merges an arbitrary thread of messages into
 * a single auditable brief while preserving per-message provenance.
 *
 * Deterministic merge rules:
 *  - Messages are concatenated in chronological order with a separator that
 *    keeps each message's span locatable in the merged text.
 *  - Contradiction detection: if two messages state different values for the
 *    same pillar keyword (e.g. two different deadlines), both are flagged.
 *
 * Round 4 upgrade: value normalization so "2 weeks" vs "3 weeks" and
 * "50k" vs "50,000" are recognized as the SAME requirement key with
 * DIFFERENT values -> real conflict pairs with message indexes.
 */

const SEPARATOR = '\n---\n';

/** Extract text safely whether caller passes plain strings or { text } message objects. */
function messageTextOf(m) {
  return typeof m === 'string' ? m : String(m?.text ?? '');
}

/** Merge a thread of messages into one auditable text block. */
function mergeThread(messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { merged: '', message_count: 0, spans: [] };
  }
  const spans = [];
  let offset = 0;
  const parts = [];
  for (const m of messages) {
    const text = messageTextOf(m);
    spans.push({ index: spans.length, start: offset, end: offset + text.length });
    parts.push(text);
    offset += text.length + SEPARATOR.length;
  }
  return { merged: parts.join(SEPARATOR), message_count: messages.length, spans };
}

// ---------------------------------------------------------------------------
// Round 4: value normalization + conflict pairing
// ---------------------------------------------------------------------------

/** Normalize a raw captured value into a canonical comparable form. */
function normalizeValue(key, raw) {
  let v = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (key === 'budget') {
    // strip currency symbols, commas, spaces; map k/m suffixes to numbers
    const m = v.match(/(\d[\d,]*(?:\.\d+)?)\s*([km])?/);
    if (m) {
      let n = parseFloat(m[1].replace(/,/g, ''));
      if (m[2] === 'k') n *= 1000;
      if (m[2] === 'm') n *= 1_000_000;
      return String(Math.round(n));
    }
    return v.replace(/[^a-z0-9]/g, '');
  }
  if (key === 'deadline') {
    // map relative durations to a canonical unit: days
    const m = v.match(/(\d+)\s*(day|week|month)s?/);
    if (m) {
      const n = parseInt(m[1], 10);
      const unit = m[2];
      if (unit === 'day') return `${n}d`;
      if (unit === 'week') return `${n * 7}d`;
      if (unit === 'month') return `${n * 30}d`;
    }
    // map weekday names to canonical form
    const days = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'];
    const di = days.findIndex((d) => v.includes(d));
    if (di >= 0) return `weekday:${days[di]}`;
    // Round 5 hotfix: calendar dates ("March 15" vs "April 2") must be
    // comparable so conflicting dates across a thread are flagged.
    const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
    const dm = v.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/);
    if (dm) {
      const mi = MONTHS.indexOf(dm[1].slice(0, 3));
      return `monthday:${String(mi + 1).padStart(2, '0')}-${String(parseInt(dm[2], 10)).padStart(2, '0')}`;
    }
    // ISO-ish dates: keep digits only
    const digits = v.replace(/[^0-9]/g, '');
    return digits ? `date:${digits}` : v;
  }
  if (key === 'pages') {
    const m = v.match(/\d+/);
    return m ? m[0] : v;
  }
  return v;
}

const REQUIREMENT_PATTERNS = [
  { key: 'deadline', re: /\b(?:by|before|due|deadline)\s+(?:in\s+)?(\d+\s*(?:day|week|month)s?)/gi },
  { key: 'deadline', re: /\b(?:in|within|for)\s+(\d+\s*(?:day|week|month)s?)\b/gi },
  // Round 5 hotfix: real clients state durations without trigger words
  // ("Timeline is 2 weeks", "actually take 1 month"). Catch-all duration
  // pattern so ANY stated duration counts as a timeline value candidate.
  { key: 'deadline', re: /\b(?:timeline|deadline|duration|delivery|turnaround)\s*(?:is|of|:)?\s*(\d+\s*(?:day|week|month)s?)/gi },
  { key: 'deadline', re: /\b(?:take|takes|taking)\s+(\d+\s*(?:day|week|month)s?)/gi },
  { key: 'deadline', re: /\b(\d+\s*(?:day|week|month)s?)\b/gi },
  // Round 5 hotfix: calendar dates ("March 15" vs "April 2") are real
  // deadline values that must be compared across thread messages.
  // Capture group includes the FULL date phrase so normalizeValue can
  // canonicalize "March 15" -> monthday:03-15.
  { key: 'deadline', re: /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})\b/gi },
  { key: 'budget', re: /\b(?:budget|price|cost|rate)\s*(?:is|of|:)?\s*(?:around|about|~)?\s*((?:₹|rs\.?|inr|\$|usd|€|£)?\s*\d[\d,]*(?:\s*[kKmMlL])?)/gi },
  // Round 5 hotfix: singular forms ("1 page", "3 screen") must match too.
  { key: 'pages', re: /\b(\d{1,3})\s*(?:pages?|screens?|sections?)\b/gi },
];

/**
 * Deterministic contradiction scan with value normalization.
 * Returns conflict PAIRS: { key, values: [{value, message_indexes}], conflict: true }
 * Only keys with 2+ distinct normalized values are reported.
 */
function scanContradictions(messages) {
  const byKey = new Map(); // key -> normalizedValue -> [message indexes]
  messages.forEach((m, i) => {
    const text = messageTextOf(m);
    for (const { key, re } of REQUIREMENT_PATTERNS) {
      re.lastIndex = 0;
      let match;
      while ((match = re.exec(text)) !== null) {
        const norm = normalizeValue(key, match[1]);
        if (!norm) continue;
        if (!byKey.has(key)) byKey.set(key, new Map());
        const byValue = byKey.get(key);
        if (!byValue.has(norm)) byValue.set(norm, []);
        byValue.get(norm).push(i);
      }
    }
  });
  const conflicts = [];
  for (const [key, byValue] of byKey) {
    const distinct = [...byValue.keys()];
    if (distinct.length > 1) {
      conflicts.push({
        key,
        conflict: true,
        values: distinct.map((value) => ({
          value,
          message_indexes: byValue.get(value),
        })),
      });
    }
  }
  return conflicts;
}

export { mergeThread, scanContradictions, normalizeValue, SEPARATOR };