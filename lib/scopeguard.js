/**
 * BriefReady — Phase 1 (Round 3): Scope Guard (Mid-Project Change Control).
 *
 * Generalized, zero-hardcoding classifier for follow-up client messages against
 * any locked Scope Record.
 *
 * Enforces:
 *  - PII masking before any model call (lib/pii.js)
 *  - Unit-normalised cross-message contradiction detection (lib/threads.js)
 *  - Itemised quote-buffer from deterministic risk factors (lib/risk.js)
 *  - Pure-code Span-Lock Gate on Covered verdicts: a Covered verdict MUST cite
 *    an existing locked clause verbatim; fabricated citations are downgraded.
 *  - Change-order reply computed strictly from user-entered rate & hours.
 */

import { maskPII } from './pii.js';
import { scanContradictions } from './threads.js';
import { scopeCreepRisk } from './risk.js';
import { callLLM } from './llm.js';

const GUARD_SYSTEM = `You are Scope Guard, BriefReady's mid-project change-control auditor.
You receive:
1) LOCKED CLAUSES (the agreed project scope)
2) A FOLLOW-UP CLIENT MESSAGE

Classify the follow-up message into EXACTLY ONE verdict:
- "Covered": The requested work is explicitly included in one of the LOCKED CLAUSES. You MUST copy that clause's exact verbatim text into "cited_clause_quote".
- "Not covered": The message asks for new deliverables, features, or scope not present in LOCKED CLAUSES (or contradicts an agreed deadline/budget/page count).
- "Needs decision": The message is ambiguous (fails the Two-Builder Test) and requires an Option A vs Option B choice before quoting or building.

Return STRICT JSON only:
{
  "verdict": "Covered|Not covered|Needs decision",
  "cited_clause_quote": "<exact verbatim substring from LOCKED CLAUSES if Covered, else empty string>",
  "requested_change": "<concise summary of what the client is asking for>",
  "reason": "<1-2 sentence explanation>",
  "option_a": "<if Needs decision, concrete Option A>",
  "option_b": "<if Needs decision, concrete Option B>"
}`;

function norm(s) {
  return String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function findMatchingClause(clauses, quote) {
  const nq = norm(quote);
  if (!nq) return null;
  for (const c of clauses) {
    const raw = String(c?.source_quote || c?.text || '');
    if (!raw) continue;
    if (norm(raw).includes(nq) || nq.includes(norm(raw))) {
      return c;
    }
  }
  return null;
}

function tokenize(s) {
  const STOP = new Set([
    'the','and','for','with','that','this','from','into','your','will','have','need','want',
    'also','just','can','you','add','make','please','like','some','more','about','into','our',
    'page','pages','site','website','app','project','work','time','could','would','should'
  ]);
  return norm(s)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP.has(w));
}

function deterministicClassify(clauses, followup) {
  const fTokens = new Set(tokenize(followup));
  const hasVague = /\b(asap|quickly|modern|clean|simple|flexible|maybe|somehow|better|nice|more)\b/i.test(followup);

  let bestClause = null;
  let bestScore = 0;
  for (const c of clauses) {
    const cTokens = tokenize(`${c?.pillar || ''} ${c?.source_quote || ''} ${c?.text || ''}`);
    if (!cTokens.length) continue;
    const hits = cTokens.filter((t) => fTokens.has(t)).length;
    const ratio = hits / Math.max(1, Math.min(cTokens.length, fTokens.size || 1));
    if (hits >= 2 && ratio > bestScore) {
      bestScore = ratio;
      bestClause = c;
    }
  }

  if (bestClause && bestScore >= 0.45 && !/\b(also|add|extra|new|plus|another|instead)\b/i.test(followup)) {
    return {
      verdict: 'Covered',
      cited_clause_quote: String(bestClause.source_quote || bestClause.text || ''),
      requested_change: followup.slice(0, 140),
      reason: `Matches locked clause in ${bestClause.pillar || 'Scope'}.`,
    };
  }

  if (hasVague && fTokens.size <= 4) {
    return {
      verdict: 'Needs decision',
      cited_clause_quote: '',
      requested_change: followup.slice(0, 140),
      reason: 'Follow-up phrasing is open to two incompatible interpretations.',
      option_a: 'Option A: Keep within existing scope with minimal adjustment.',
      option_b: 'Option B: Treat as a separate scoped addition with updated timeline.',
    };
  }

  return {
    verdict: 'Not covered',
    cited_clause_quote: '',
    requested_change: followup.slice(0, 140),
    reason: 'No locked clause in the agreed Scope Record covers this request.',
  };
}

function buildQuoteBuffer({ followup, contradictions, verdict, estimated_hours }) {
  const r = scopeCreepRisk(followup, {
    missing_pillars: 0,
    contradiction_keys: contradictions.length,
  });
  const items = [];
  if (r.factors.unbounded_markers > 0) {
    items.push({
      factor: 'Unbounded urgency / open-ended phrasing',
      count: r.factors.unbounded_markers,
      reason: 'Phrases like "ASAP", "quickly", or "whatever" hide schedule or scope assumptions.',
    });
  }
  if (r.factors.subjective_words > 0) {
    items.push({
      factor: 'Subjective quality terms',
      count: r.factors.subjective_words,
      reason: 'Terms like "modern", "clean", or "better" need concrete visual or acceptance criteria.',
    });
  }
  if (contradictions.length > 0) {
    items.push({
      factor: 'Cross-message value contradiction',
      count: contradictions.length,
      reason: `Conflicts with earlier agreed values (${contradictions.map((c) => c.key).join(', ')}).`,
    });
  }

  // Compressed timeline / tight deadline check (e.g. "4-day deadline", "in 4 days", "tomorrow")
  const tightMatch = followup.match(/\b(?:(\d+)\s*-?\s*day(?:s)?|today|tomorrow|next\s+week|this\s+week|1\s*-?\s*week)\b/i);
  const tightDays = tightMatch && tightMatch[1] ? Number(tightMatch[1]) : null;
  const hasDeadlineContradiction = contradictions.some((c) => c.key === 'deadline');
  const hasCompressedTimeline =
    Boolean(tightMatch && (tightDays === null || tightDays <= 7)) ||
    hasDeadlineContradiction;
  if (hasCompressedTimeline && !hasDeadlineContradiction && tightMatch) {
    items.push({
      factor: 'Compressed timeline pressure',
      count: 1,
      reason: 'Short turnarounds ("' + tightMatch[0] + '") raise QA, integration, and delivery schedule risk.',
    });
  }

  const depMatches =
    followup.match(
      /\b(login|auth|signup|account|payment|checkout|stripe|razorpay|wallet|subscription|billing|gps|tracking|location|maps?|geofenc(?:e|ing)?|admin|dashboard|database|realtime|notification|push|chat|analytics|integration|api)\b/gi
    ) || [];
  const depCount = new Set(depMatches.map((m) => m.toLowerCase())).size;
  if (depCount > 0) {
    items.push({
      factor: 'Hidden technical dependency',
      count: depCount,
      reason: 'Mentions stateful features (auth, payments, wallet, GPS/tracking, or admin) that expand backend, security, and QA effort.',
    });
  }

  const nHours = Number(estimated_hours);
  const hours = Number.isFinite(nHours) && nHours > 0 ? nHours : 0;
  if (hours >= 4) {
    items.push({
      factor: 'Significant extra build effort',
      count: 1,
      reason: `Estimated +${hours} extra hours represents material mid-project scope expansion.`,
    });
  }

  const verdictRisk = verdict === 'Not covered' ? 25 : verdict === 'Needs decision' ? 15 : 0;
  const timelineRisk = hasCompressedTimeline ? 18 : 0;
  const depRisk = Math.min(depCount * 15, 45);
  const hoursRisk = hours >= 10 ? 20 : hours >= 4 ? 12 : hours > 0 ? 6 : 0;
  const risk_score = Math.min(100, verdictRisk + r.risk + timelineRisk + depRisk + hoursRisk);
  const risk_level = risk_score >= 60 ? 'high' : risk_score >= 30 ? 'medium' : 'low';
  return {
    risk_score,
    risk_level,
    items,
  };
}

function buildChangeOrderReply({ requested_change, rate_per_hour, estimated_hours, contradictions }) {
  const nRate = Number(rate_per_hour);
  const nHours = Number(estimated_hours);
  const rate = Number.isFinite(nRate) && nRate > 0 ? nRate : 0;
  const hours = Number.isFinite(nHours) && nHours > 0 ? nHours : 0;
  const hasCost = rate > 0 && hours > 0;
  const total = Math.round(rate * hours * 100) / 100;

  const conflictLine = contradictions.length
    ? `\nNote: This also updates our earlier ${contradictions.map((c) => `${c.key} (${(c.values || []).map((v) => v.value).join(' vs ')})`).join(', ')}.`
    : '';

  if (hasCost) {
    return (
      `Thanks for sharing this update! Because "${requested_change}" sits outside our locked Scope Record, ` +
      `I can add it as a Change Order: estimated ${hours} hrs @ ${rate}/hr = ${total} total.` +
      `${conflictLine}\nWould you like me to proceed with this Change Order, or keep our original scope?`
    );
  }
  return (
    `Thanks for sharing this update! Because "${requested_change}" is outside our locked Scope Record, ` +
    `I'll treat it as a separate Change Order once we confirm the extra hours and timeline.` +
    `${conflictLine}\nWould you like me to send a quick Change Order estimate, or keep our original scope?`
  );
}

async function callGuardLLM(clauses, maskedFollowup, cfg) {
  const clauseText = clauses
    .map((c, i) => `[${i + 1}] (${c.pillar || 'Scope'}) "${c.source_quote || c.text || ''}"`)
    .join('\n');
  return callLLM(
    GUARD_SYSTEM,
    `LOCKED CLAUSES:\n${clauseText || '(none)'}\n\nFOLLOW-UP CLIENT MESSAGE:\n"""\n${maskedFollowup}\n"""`,
    cfg
  );
}

/**
 * Evaluate a follow-up client message against locked Scope Record clauses.
 */
async function evaluateScopeGuard({
  locked_clauses = [],
  followup_text = '',
  rate_per_hour = 0,
  estimated_hours = 0,
  use_llm = false,
  llm_configs = [],
}) {
  const rawFollowup = String(followup_text ?? '').trim();
  const maskedFollowup = maskPII(rawFollowup);
  const pii_masked = maskedFollowup !== rawFollowup;

  const clauses = Array.isArray(locked_clauses)
    ? locked_clauses.filter((c) => c && (c.source_quote || c.text))
    : [];

  // Cross-message unit-normalised contradiction check (lib/threads.js)
  const lockedBody = clauses.map((c) => String(c.source_quote || c.text || '')).join('. ');
  const contradictions = scanContradictions([
    { text: lockedBody },
    { text: maskedFollowup },
  ]) || [];

  let rawResult = null;
  let mode = 'deterministic-fallback';
  let llm_error = null;

  if (use_llm && Array.isArray(llm_configs) && llm_configs.length > 0) {
    for (const cfg of llm_configs) {
      try {
        rawResult = await callGuardLLM(clauses, maskedFollowup, cfg);
        mode = 'llm-scope-guard';
        llm_error = null;
        break;
      } catch (err) {
        llm_error = String(err.message || err).slice(0, 300);
        rawResult = null;
      }
    }
  }

  if (!rawResult) {
    rawResult = deterministicClassify(clauses, maskedFollowup);
  }

  // Pure-code Span-Lock Gate on Covered verdicts (model cannot bypass)
  let verdict = ['Covered', 'Not covered', 'Needs decision'].includes(rawResult.verdict)
    ? rawResult.verdict
    : 'Needs decision';
  let cited_clause = null;
  let span_locked = true;

  if (verdict === 'Covered') {
    cited_clause = findMatchingClause(clauses, rawResult.cited_clause_quote);
    if (!cited_clause) {
      verdict = 'Needs decision';
      span_locked = false;
      rawResult.reason = 'Model cited a clause not found verbatim in the locked Scope Record — downgraded for human decision.';
      rawResult.option_a = rawResult.option_a || 'Option A: Confirm this is included in an existing clause.';
      rawResult.option_b = rawResult.option_b || 'Option B: Treat as a Not covered Change Order.';
    }
  }

  // If unit-normalised contradictions exist (e.g. deadline or budget changed), it cannot silently be Covered.
  if (verdict === 'Covered' && contradictions.length > 0) {
    verdict = 'Not covered';
    rawResult.reason = `Follow-up contradicts earlier locked values (${contradictions.map((c) => c.key).join(', ')}).`;
  }

  const requested_change = String(rawResult.requested_change || maskedFollowup.slice(0, 140));
  const quote_buffer = buildQuoteBuffer({ followup: maskedFollowup, contradictions, verdict, estimated_hours });
  const change_order_reply = verdict === 'Not covered'
    ? buildChangeOrderReply({ requested_change, rate_per_hour, estimated_hours, contradictions })
    : '';

  return {
    mode,
    llm_error,
    pii_masked,
    masked_followup: maskedFollowup,
    verdict,
    span_locked,
    cited_clause,
    requested_change,
    reason: String(rawResult.reason || ''),
    option_a: rawResult.option_a ? String(rawResult.option_a) : undefined,
    option_b: rawResult.option_b ? String(rawResult.option_b) : undefined,
    contradictions,
    quote_buffer,
    change_order_reply,
  };
}

export { evaluateScopeGuard };
