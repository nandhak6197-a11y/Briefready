/**
 * BriefReady — Stage 3: Deterministic Span-Lock Gate (pure code, zero deps).
 *
 * Verifies that every source_quote produced by the model (or fallback scanner)
 * exists verbatim in the original client text. Matching is done on
 * whitespace-normalised character offsets so that line-break / double-space
 * differences do not cause false downgrades, but fabricated or paraphrased
 * quotes always fail.
 *
 * Complexity:
 *  - normalise(): O(n) in text length.
 *  - verifyQuote(): O(n + m) per quote using indexOf on the normalised text
 *    (n = original length, m = quote length). Overall O(q * (n + m)) for q
 *    quotes; trivial at the 10k-char input cap.
 */

/** Collapse all whitespace runs to single spaces, trim, lowercase for compare. */
function normalise(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Locate a quote inside the original text.
 * Returns { found, start, end } where start/end are offsets into the
 * ORIGINAL text (best-effort mapping through the normalised view).
 */
function locateQuote(originalText, quote) {
  const normOriginal = normalise(originalText);
  const normQuote = normalise(quote);
  if (!normQuote) return { found: false, start: -1, end: -1 };
  const idx = normOriginal.indexOf(normQuote);
  if (idx === -1) return { found: false, start: -1, end: -1 };
  // Map normalised offset back to original text offsets (approximate but
  // sufficient for spotlighting: we return the raw index in the original too
  // when an exact raw match exists).
  const rawIdx = String(originalText).indexOf(String(quote));
  const start = rawIdx !== -1 ? rawIdx : idx;
  const end = start + String(quote).length;
  return { found: true, start, end };
}

/**
 * The Span-Lock Gate.
 * @param {string} originalText - the client's pasted request.
 * @param {Array} items - audit items each with a `source_quote` field.
 * @returns {Array} items with `span_locked: true|false` and, when false,
 *   `downgraded: true` if the item was Confirmed (Confirmed -> Needs Human Check).
 */
function spanLockGate(originalText, items) {
  return (items || []).map((item) => {
    const quote = item.source_quote ?? item.sourceQuote ?? '';
    const loc = locateQuote(originalText, quote);
    const out = { ...item, span_locked: loc.found };
    if (!loc.found) {
      out.span_lock_status = 'FAILED — quote not found verbatim in source';
      if (item.status === 'Confirmed') {
        out.status = 'Needs Human Check';
        out.downgraded = true;
      }
    } else {
      out.span_lock_status = 'LOCKED';
      out.span_start = loc.start;
      out.span_end = loc.end;
    }
    return out;
  });
}

export { normalise, locateQuote, spanLockGate };