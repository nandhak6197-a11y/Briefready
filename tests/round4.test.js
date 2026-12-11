/**
 * BriefReady — Round 4: Deterministic test suite for the new modules.
 * Run: node tests/round4.test.js
 */
import { scanContradictions, normalizeValue } from '../lib/threads.js';
import { scopeCreepRisk } from '../lib/risk.js';
import { deterministicAudit } from '../lib/audit.js';
import { maskPII } from '../lib/pii.js';
import { spanLockGate } from '../lib/spanlock.js';

let pass = 0, fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name} ${detail}`); }
}

// --- 1. Contradiction detection with normalization ---
const msgs = [
  { text: 'I need the website done in 2 weeks.' },
  { text: 'Actually, make it in 3 weeks, I changed my mind.' },
  { text: 'Budget is around 50k.' },
  { text: 'On second thought budget is 50,000 rupees.' },
  { text: 'We need 5 pages.' },
  { text: 'Make it 8 pages please.' },
];
const conflicts = scanContradictions(msgs);
const keys = conflicts.map((c) => c.key).sort();
check('deadline contradiction detected', keys.includes('deadline'), JSON.stringify(keys));
check('pages contradiction detected', keys.includes('pages'), JSON.stringify(keys));
const budgetConflict = conflicts.find((c) => c.key === 'budget');
check('budget 50k == 50,000 normalized to same value (no false conflict)',
  !budgetConflict || budgetConflict.values.length === 1 ||
  budgetConflict.values.every((v) => v.value === budgetConflict.values[0].value),
  JSON.stringify(budgetConflict));
const deadlineConflict = conflicts.find((c) => c.key === 'deadline');
check('deadline conflict has 2 distinct normalized values',
  !!deadlineConflict && deadlineConflict.values.length >= 2,
  JSON.stringify(deadlineConflict));

// --- 2. normalizeValue unit tests ---
check('normalize 2 weeks -> 14d', normalizeValue('deadline', '2 weeks') === '14d');
check('normalize 50k -> 50000', normalizeValue('budget', '50k') === '50000');
check('normalize 50,000 -> 50000', normalizeValue('budget', '50,000') === '50000');

// --- 3. Scope-creep risk ---
const vague = 'We need a modern clean nice website asap, budget is flexible.';
const crisp = 'Deliverable: 5-page site. Deadline: 2026-12-20. Budget: 50000. Acceptance: works on mobile. We will provide logo and photos.';
const riskVague = scopeCreepRisk(vague, { missing_pillars: 3, contradiction_keys: 1 });
const riskCrisp = scopeCreepRisk(crisp, { missing_pillars: 0, contradiction_keys: 0 });
check('vague brief scores higher risk than crisp brief', riskVague.risk > riskCrisp.risk,
  `${riskVague.risk} vs ${riskCrisp.risk}`);
check('risk in [0,100]', riskVague.risk >= 0 && riskVague.risk <= 100 && riskCrisp.risk >= 0 && riskCrisp.risk <= 100);
check('risk level is low/medium/high', ['low','medium','high'].includes(riskVague.level));

// --- 4. Deterministic stability (same input -> same output) ---
const a1 = JSON.stringify(deterministicAudit(vague));
const a2 = JSON.stringify(deterministicAudit(vague));
check('deterministic audit stable across runs', a1 === a2);

// --- 5. PII masking still works ---
const pii = maskPII('contact john.doe@example.com or 9876543210');
check('email masked', !pii.includes('john.doe@example.com'), pii);
check('phone masked', !pii.includes('9876543210'), pii);

// --- 6. Span-lock gate rejects fabricated quotes ---
const text = 'We need a website by 2026-12-20.';
const locked = spanLockGate(text, [
  { pillar: 'Timeline & Constraints', label: 'test', status: 'Confirmed', source_quote: 'by 2026-12-20', detection: 'x' },
  { pillar: 'Timeline & Constraints', label: 'test', status: 'Confirmed', source_quote: 'by 2025-01-01', detection: 'x' },
]);
const confirmed = locked.filter((i) => i.status === 'Confirmed');
check('fabricated quote downgraded', confirmed.length === 1 && confirmed[0].source_quote === 'by 2026-12-20',
  JSON.stringify(confirmed));

console.log(`\nRound 4 tests: ${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);