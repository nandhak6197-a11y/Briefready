/**
 * BriefReady — Round 3: Competitive differentiation scaffolding.
 *
 * The Round 1 analysis flagged weakness #5: "no competitive differentiation
 * depth". This module is the structured comparison table that the UI renders
 * and that gets filled in with real screenshots during Round 3 field work.
 *
 * Status values: 'verified' (we ran it), 'public-pages-only' (we read docs),
 * 'untested' (placeholder — do not claim in front of judges until filled).
 */

const COMPETITORS = [
  {
    name: 'ScopeMaster',
    category: 'Scope definition SaaS',
    our_advantage: 'Evidence-locked quotes + deterministic Span-Lock Gate; ScopeMaster has no verbatim-span verification.',
    status: 'public-pages-only',
  },
  {
    name: 'Wethos',
    category: 'Freelance proposal/scoping',
    our_advantage: 'Adversarial Two-Builder Test surfaces ambiguity Wethos silently resolves; we never invent requirements.',
    status: 'public-pages-only',
  },
  {
    name: 'Bonsai',
    category: 'Contract + proposal automation',
    our_advantage: 'Brief Readiness Indicator is transparent and falsifiable; Bonsai hides its scoping logic.',
    status: 'public-pages-only',
  },
  {
    name: 'Single-prompt LLM baseline',
    category: 'Raw ChatGPT/Claude usage',
    our_advantage: 'Baseline comparison is the benchmark harness itself (H1–H5); we measure, they guess.',
    status: 'verified',
  },
];

function competitorTable() {
  return COMPETITORS.map((c) => ({ ...c }));
}

export { competitorTable, COMPETITORS };