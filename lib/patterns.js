/**
 * BriefReady — Curated Ambiguity Pattern Library (Round 2 upgrade).
 *
 * A deterministic, domain-agnostic backstop for the Two-Builder Test.
 * Each pattern names a class of ambiguity that has burned real freelancers,
 * ships with a canonical A-vs-B divergent interpretation pair, and a
 * recommended client question. Used by the audit engine as a second opinion
 * alongside (or instead of) the LLM.
 *
 * Complexity: O(p) pattern checks per brief, each O(text) regex scan.
 */

const AMBIGUITY_CLASSES = [
  {
    id: 'urgency',
    label: 'Unbounded urgency',
    triggers: ['asap', 'quickly', 'fast', 'urgent', 'immediately', 'rush', 'right away'],
    why: 'Two builders read "ASAP" as "tonight" and "next Friday".',
    option_a: 'Option A: MVP in 5 working days, reduced scope, fixed date in writing.',
    option_b: 'Option B: standard 2–3 week build with milestone dates + revision window.',
    question: 'What is the exact delivery date you need, and what is the hard deadline?',
  },
  {
    id: 'subjective-style',
    label: 'Subjective style words',
    triggers: ['modern', 'clean', 'simple', 'sleek', 'premium', 'attractive', 'professional', 'nice', 'good', 'best'],
    why: '"Modern" means glassmorphism to one builder and brutalism to another.',
    option_a: 'Option A: reference-driven — client supplies 2–3 visual references.',
    option_b: 'Option B: style contract — agreed palette/type/layout rules before build.',
    question: 'Can you share 2–3 visual references (links) that match what you mean?',
  },
  {
    id: 'scope-creep',
    label: 'Implicit feature creep',
    triggers: ['and also', 'plus', 'one more thing', 'small addition', 'just add', 'while you are at it'],
    why: 'Every "small addition" is a scope change with a hidden cost.',
    option_a: 'Option A: treat as change request — quoted separately.',
    option_b: 'Option B: fold into MVP only if scope is re-baselined in writing.',
    question: 'Is this in the original scope, or a new requirement we should quote?',
  },
  {
    id: 'ownership',
    label: 'Content & asset ownership',
    triggers: ['you can use', 'find something', 'we will provide', 'use our logo', 'stock photos', 'copywriting'],
    why: 'Who supplies content, and who owns it after delivery, is rarely stated.',
    option_a: 'Option A: client supplies all final content before build starts.',
    option_b: 'Option B: builder drafts placeholder content; client approves in writing.',
    question: 'Who provides final text, images, and logo — and when?',
  },
  {
    id: 'revision',
    label: 'Unbounded revisions',
    triggers: ['unlimited revisions', 'as many changes', 'keep changing', 'tweak later', 'small changes'],
    why: '"Unlimited revisions" is the classic margin-killer.',
    option_a: 'Option A: fixed revision rounds (e.g. 2) defined in the contract.',
    option_b: 'Option B: time-boxed revision window after launch.',
    question: 'How many revision rounds are included, and what counts as a new request?',
  },
  {
    id: 'done',
    label: 'Undefined "done"',
    triggers: ['looks good', 'when it is ready', 'launch', 'go live', 'final version', 'complete'],
    why: 'Without acceptance criteria, "done" is defined by whoever is most frustrated.',
    option_a: 'Option A: written acceptance checklist signed before launch.',
    option_b: 'Option B: launch gated on a demo against pre-agreed criteria.',
    question: 'What are the exact acceptance criteria for launch approval?',
  },
  {
    id: 'website-scope',
    label: 'Website scope ambiguity',
    triggers: ['website', 'store'],
    why: '"Website" can mean 1 landing page or a 20-page CMS platform.',
    option_a: 'Option A: single-page / landing scope, fixed page count.',
    option_b: 'Option B: multi-page scope with sitemap agreed in writing.',
    question: 'How many pages do you need, and do you need a CMS or admin panel?',
  },
  {
    id: 'app-scope',
    label: 'App / platform scope ambiguity',
    triggers: ['app', 'mobile app', 'platform', 'system', 'portal', 'dashboard'],
    why: '"App" or "platform" can mean a single-platform MVP or a full cross-platform release with backend.',
    option_a: 'Option A: single-platform MVP (iOS, Android, or web) with core screens only.',
    option_b: 'Option B: full cross-platform release with user accounts, admin panel, and backend.',
    question: 'Which platforms are required at launch, and how many core screens?',
  },
  {
    id: 'integration',
    label: 'Hidden integrations',
    triggers: ['payment', 'login', 'booking', 'api', 'integration', 'sync', 'import'],
    why: 'Integrations carry auth, edge cases, and third-party limits nobody budgets for.',
    option_a: 'Option A: single provider, happy path only, documented limits.',
    option_b: 'Option B: full integration suite with error handling + fallbacks.',
    question: 'Which exact providers/accounts are needed, and who owns those accounts?',
  },
  {
    id: 'codemix-urgency',
    label: 'Code-mixed timeline / urgency',
    triggers: ['jaldi', 'fatafat', 'turant', 'seekiram', 'udane', 'asap'],
    why: 'Code-mixed urgency words ("jaldi", "seekiram") do not specify a calendar deadline.',
    option_a: 'Option A: 5-day MVP launch with reduced scope and fixed date.',
    option_b: 'Option B: 2–3 week full build with milestone checkpoints.',
    question: 'What exact calendar date do you need this live by?',
  },
  {
    id: 'codemix-vague',
    label: 'Code-mixed subjective style',
    triggers: ['simple sa', 'achha sa', 'badiya', 'nalla', 'konjam', 'clean sa', 'tagda', 'mast', 'jhakas', 'solid', 'dope', 'superb'],
    regexes: [/\b(nice|good|clean|simple|neat|fresh|cool)-\1\b/gi],
    why: 'Code-mixed or colloquial style qualifiers leave visual complexity and layout undefined.',
    option_a: 'Option A: reference-driven — client shares 2–3 example links.',
    option_b: 'Option B: template-based minimalist layout agreed before build.',
    question: 'Could you share 2 reference links showing the look you want?',
  },
  {
    id: 'deferred-decision',
    label: 'Deferred pricing or assets',
    triggers: ['baad mein', 'dekh lenge', 'apram', 'appuram', 'nego later', 'negotiate later', 'discuss later', 'decide later', "we'll see", 'tbd', 'tba', 'flexible'],
    regexes: [/\b(?:nego(?:tiate)?|discuss|decide|finali[sz]e|send|share|confirm)\s+(?:it\s+)?(?:later|afterwards?|baad\s+mein|apram)\b/gi],
    why: 'Deferring budget, scope, or reference assets leaves commercial terms open after work starts.',
    option_a: 'Option A: lock fixed price and asset handoff date before kickoff.',
    option_b: 'Option B: bill a paid discovery milestone first, then quote the full build.',
    question: 'Can we confirm the budget range and asset handoff date before starting?',
  },
  {
    id: 'fuzzy-timeline',
    label: 'Fuzzy or informal deadline',
    triggers: ['end of week', 'end of wk', 'eow', 'eom', 'this wk', 'next wk', 'maybe', 'whenever', 'soon'],
    regexes: [/\b(?:fast|quick|soon|early|asap|urgent)(?:ish|-[a-z]{1,2})\b/gi],
    why: 'Informal or hedged timelines ("end of wk", "fastish", "urgent-a", "maybe") create conflicting delivery expectations.',
    option_a: 'Option A: commit to an exact calendar delivery date with written sign-off.',
    option_b: 'Option B: target a milestone date contingent on receiving client inputs on time.',
    question: 'What exact calendar date are we targeting, and is it a hard launch deadline?',
  },
  {
    id: 'phased-scope',
    label: 'Phased / v1 scope boundary',
    triggers: ['v1', 'v2', 'phase 1', 'phase 2', 'for now', 'mvp only'],
    regexes: [/\bno\s+(?:online\s+)?(?:payment|checkout|login|auth|cms|admin|backend|booking|chat|notifications?)(?:\s+gateway)?\b/gi],
    why: 'Versioned or negated scope ("for v1", "no online payment") must be explicitly documented as out-of-scope for Phase 1.',
    option_a: 'Option A: explicitly exclude these items from Phase 1 and quote Phase 2 separately.',
    option_b: 'Option B: build Phase 1 with hooks/placeholders ready for Phase 2 expansion.',
    question: 'Should excluded items be written into the contract as Phase 2 out-of-scope?',
  },
];

/**
 * Scan text against the pattern library.
 * @param {string} text
 * @returns {Array} findings with verbatim quotes and A/B options.
 */
function scanPatterns(text) {
  const raw = String(text ?? '');
  const findings = [];
  const seen = new Set();

  const recordMatch = (cls, quote) => {
    const pillar = pillarFor(cls.id);
    const key = `${pillar}::${quote.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      pillar,
      label: cls.label,
      status: 'Unclear',
      source_quote: quote,
      detection: 'pattern-library',
      pattern_id: cls.id,
      why: cls.why,
      option_a: cls.option_a,
      option_b: cls.option_b,
      question: cls.question,
    });
  };

  for (const cls of AMBIGUITY_CLASSES) {
    for (const word of cls.triggers || []) {
      const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
      let m;
      let count = 0;
      while ((m = re.exec(raw)) !== null && count < 6) {
        recordMatch(cls, m[0]);
        count++;
        if (m.index === re.lastIndex) re.lastIndex++;
      }
    }
    for (const srcRe of cls.regexes || []) {
      const re = new RegExp(srcRe.source, srcRe.flags.includes('g') ? srcRe.flags : `${srcRe.flags}g`);
      let m;
      let count = 0;
      while ((m = re.exec(raw)) !== null && count < 6) {
        recordMatch(cls, m[0]);
        count++;
        if (m.index === re.lastIndex) re.lastIndex++;
      }
    }
  }
  return findings;
}

function pillarFor(id) {
  switch (id) {
    case 'urgency':
    case 'codemix-urgency':
    case 'deferred-decision':
    case 'fuzzy-timeline':
      return 'Timeline & Constraints';
    case 'scope-creep':
    case 'phased-scope':
    case 'integration':
      return 'Functional Scope';
    case 'platform': return 'Deliverable Artifact';
    case 'done': return 'Definition of Done';
    case 'ownership': return 'Inputs & Ownership';
    default: return 'Deliverable Artifact';
  }
}

export { AMBIGUITY_CLASSES, scanPatterns };