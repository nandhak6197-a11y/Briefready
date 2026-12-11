/**
 * BriefReady — Round 4: Scope-creep risk scoring.
 *
 * Deterministic O(n) scan over the brief text that estimates how likely the
 * project is to scope-creep, based on:
 *   - count of unbounded/urgency markers (asap, quickly, urgent...)
 *   - count of subjective vagueness words (modern, clean, nice...)
 *   - missing pillars (each missing pillar = open-ended surface area)
 *   - contradiction density (conflicting values across a thread)
 *
 * Score model (all deterministic, same input -> same output):
 *   base = 0
 *   + 8 per unbounded marker (cap 40)
 *   + 5 per subjective word (cap 25)
 *   + 10 per missing pillar (cap 50)
 *   + 6 per contradiction key (cap 18)
 *   risk = clamp(base, 0, 100)
 *
 * Complexity: O(n) in text length for the regex scans (single pass per
 * pattern bank), O(k) for contradiction keys. Space: O(1) accumulators.
 */

const UNBOUNDED = /\b(asap|quickly|fast|urgent|immediately|somehow|whatever|easy)\b/gi;
const SUBJECTIVE = /\b(modern|clean|simple|user-friendly|user friendly|nice|professional|attractive|good|best|premium|sleek)\b/gi;

function countMatches(text, re) {
  re.lastIndex = 0;
  let n = 0;
  while (re.exec(text) !== null) {
    n++;
    if (n >= 100) break; // guard against pathological inputs
    if (re.lastIndex === 0) break;
  }
  return n;
}

/**
 * @param {string} text - brief text (already PII-masked)
 * @param {object} opts - { missing_pillars: number, contradiction_keys: number }
 * @returns {{risk: number, level: 'low'|'medium'|'high', factors: object}}
 */
function scopeCreepRisk(text, opts = {}) {
  const t = String(text ?? '');
  const unbounded = countMatches(t, UNBOUNDED);
  const subjective = countMatches(t, SUBJECTIVE);
  const missing = Math.max(0, Number(opts.missing_pillars ?? 0));
  const contradictions = Math.max(0, Number(opts.contradiction_keys ?? 0));

  const base =
    Math.min(unbounded * 8, 40) +
    Math.min(subjective * 5, 25) +
    Math.min(missing * 10, 50) +
    Math.min(contradictions * 6, 18);
  const risk = Math.max(0, Math.min(100, base));
  const level = risk >= 60 ? 'high' : risk >= 30 ? 'medium' : 'low';

  return {
    risk,
    level,
    factors: {
      unbounded_markers: unbounded,
      subjective_words: subjective,
      missing_pillars: missing,
      contradiction_keys: contradictions,
    },
  };
}

export { scopeCreepRisk };