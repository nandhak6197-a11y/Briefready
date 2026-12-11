/**
 * BriefReady — Stage 1+2 (deterministic fallback mode) + Stage 7 readiness.
 *
 * This is the local rule scanner used when no LLM API key is configured or the
 * hosted call fails. It is deliberately deterministic: same input -> same output.
 *
 * It performs:
 *  - 5-Pillar extraction with verbatim source quotes (regex + keyword patterns)
 *  - Two-Builder Test flags on subjective / unbounded phrasing
 *  - Missing-pillar detection -> [To be confirmed]
 *  - Brief Readiness Indicator (confirmed pillars / 5)
 *  - Question ranking: Blocker / Scope-Shaper / Clarify Later
 */

const PILLARS = [
  'Deliverable Artifact',
  'Functional Scope',
  'Inputs & Ownership',
  'Timeline & Constraints',
  'Definition of Done',
];

// Pattern bank: each rule yields claims with a verbatim quote when matched.
const RULES = [
  {
    pillar: 'Timeline & Constraints',
    label: 'Unbounded timeline / urgency',
    patterns: [
      { re: /\b(asap|quickly|fast|urgent|immediately)\b/gi, kind: 'unclear' },
      { re: /\b(by|before|until)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}[\/\-.]\d{1,2}|\d+\s?(day|week|month)s?)\b/gi, kind: 'confirmed' },
      // Round 5 hotfix: "Timeline is 2 weeks" / "take 1 month" — durations
      // stated without by/before/until still confirm the Timeline pillar.
      { re: /\b(timeline|deadline|duration|delivery|turnaround)\s*(is|of|:)?\s*(\d+\s?(day|week|month)s?)\b/gi, kind: 'confirmed' },
      { re: /\b(take|takes|taking)\s+(\d+\s?(day|week|month)s?)\b/gi, kind: 'confirmed' },
      { re: /\b(end of|eod|eow|eom)\b/gi, kind: 'unclear' },
    ],
  },
  {
    pillar: 'Functional Scope',
    label: 'Implicit functional scope',
    patterns: [
      { re: /\b(website|web app|webapp|app|application|landing page|dashboard|portal|store|shop)\b/gi, kind: 'confirmed' },
      { re: /\b(login|log ?in|sign ?up|auth(entication)?|payment|booking|cart|checkout|admin panel|blog|gallery|form)\b/gi, kind: 'confirmed' },
      { re: /\b(show|display|let (people|users)|add|include|need(s)? to)\b[^.!?]*/gi, kind: 'unclear' },
    ],
  },
  {
    pillar: 'Deliverable Artifact',
    label: 'Deliverable shape',
    patterns: [
      { re: /\b(\d+\s?(page|pages|screen|screens|section|sections))\b/gi, kind: 'confirmed' },
      { re: /\b(one|single|multi)[- ]?(page|screen)\b/gi, kind: 'confirmed' },
    ],
  },
  {
    pillar: 'Definition of Done',
    label: 'Acceptance criteria',
    patterns: [
      { re: /\b(acceptance|criteria|revision|revisions|rounds? of (revisions|changes)|launch(ed)?|go[- ]live|deploy(ed)?)\b/gi, kind: 'confirmed' },
      { re: /\b(work(s)? well on (phones|mobile|desktop))\b/gi, kind: 'confirmed' },
    ],
  },
  {
    pillar: 'Inputs & Ownership',
    label: 'Content & asset ownership',
    patterns: [
      { re: /\b(logo|brand(ing)?|photos?|images?|copy(text)?|content|domain|hosting|assets?)\b/gi, kind: 'confirmed' },
      { re: /\b(we|i|client|our team)\s+(will|can|should)\s+(provide|supply|send)\b/gi, kind: 'confirmed' },
    ],
  },
];

// Subjective-vagueness markers (Two-Builder Test triggers).
const SUBJECTIVE = [
  'modern', 'clean', 'simple', 'user-friendly', 'user friendly', 'nice',
  'professional', 'attractive', 'good', 'best', 'premium', 'sleek', 'easy',
];

// A-vs-B divergent interpretation templates (deterministic, domain-agnostic).
const DIVERGENT_TEMPLATES = {
  'Unbounded timeline / urgency': {
    a: 'Option A: aggressive MVP launch (e.g. 5 working days), reduced scope, fixed date agreed in writing.',
    b: 'Option B: standard build (2–3 weeks) with milestone dates and a revision window.',
  },
  'Implicit functional scope': {
    a: 'Option A: minimal static implementation (content displayed, no backend).',
    b: 'Option B: dynamic implementation (editable content, backend/data handling).',
  },
  'Subjective vagueness': {
    a: 'Option A: client supplies 1–2 reference links that define the style.',
    b: 'Option B: builder proposes 2 style directions; client picks one in writing.',
  },
};

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Find all verbatim matches of a regex in text, returning quoted spans. */
function matchQuotes(text, re) {
  const out = [];
  const rx = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  let m;
  while ((m = rx.exec(text)) !== null) {
    out.push(m[0]);
    if (m.index === rx.lastIndex) rx.lastIndex++; // avoid zero-length loops
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Stage 1+2 combined deterministic audit.
 * @param {string} text - raw client request.
 * @returns {{items: Array, pillars: Object, readiness: number, questions: Array}}
 */
function deterministicAudit(text) {
  const raw = String(text ?? '');
  const items = [];
  const pillarHits = Object.fromEntries(PILLARS.map((p) => [p, []]));

  for (const rule of RULES) {
    for (const pat of rule.patterns) {
      const quotes = matchQuotes(raw, pat.re);
      for (const q of quotes) {
        items.push({
          pillar: rule.pillar,
          label: rule.label,
          status: pat.kind === 'confirmed' ? 'Confirmed' : 'Unclear',
          source_quote: q,
          detection: 'fallback-regex',
        });
        if (pat.kind === 'confirmed') pillarHits[rule.pillar].push(q);
      }
    }
  }

  // Two-Builder Test on subjective qualifiers.
  for (const word of SUBJECTIVE) {
    const re = new RegExp(`\\b${escapeRe(word)}\\b`, 'gi');
    const quotes = matchQuotes(raw, re);
    for (const q of quotes) {
      items.push({
        pillar: 'Deliverable Artifact',
        label: 'Subjective vagueness (Two-Builder Test)',
        status: 'Unclear',
        source_quote: q,
        detection: 'two-builder-test',
        divergent: DIVERGENT_TEMPLATES['Subjective vagueness'],
      });
    }
  }

  // Missing-pillar detection.
  const missing = PILLARS.filter((p) => pillarHits[p].length === 0);
  for (const p of missing) {
    items.push({
      pillar: p,
      label: 'Missing pillar decision',
      status: 'Missing',
      source_quote: '',
      resolution: '[To be confirmed]',
      detection: 'pillar-completeness',
    });
  }

  // Readiness indicator: confirmed pillars out of 5.
  const confirmedPillars = PILLARS.filter((p) => pillarHits[p].length > 0);
  const readiness = confirmedPillars.length;

  // Question ranking.
  const questions = [];
  for (const p of missing) {
    questions.push({
      rank: p === 'Deliverable Artifact' || p === 'Timeline & Constraints' ? 'Blocker' : 'Scope-Shaper',
      pillar: p,
      question: `Which ${p} decision is confirmed? Current status: [To be confirmed].`,
    });
  }
  const unclearLabels = new Set(items.filter((i) => i.status === 'Unclear').map((i) => i.label));
  for (const label of unclearLabels) {
    const tmpl = DIVERGENT_TEMPLATES[label];
    questions.push({
      rank: label === 'Unbounded timeline / urgency' ? 'Blocker' : 'Scope-Shaper',
      pillar: label,
      question: tmpl ? `${tmpl.a} ${tmpl.b}` : `Clarify "${label}" with two concrete options.`,
    });
  }

  return { items, pillars: pillarHits, readiness, questions, missing_pillars: missing };
}

export { deterministicAudit, PILLARS };