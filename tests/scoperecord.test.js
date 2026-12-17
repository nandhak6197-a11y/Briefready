import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalJson,
  buildCanonicalScope,
  signDecisionCode,
  verifyDecisionCode,
  evaluateRequiredTerms,
} from '../lib/scoperecord.js';

const SAMPLE_AUDIT = {
  items: [
    { pillar: 'Deliverable Artifact', status: 'Confirmed', span_locked: true, source_quote: '4-page bakery website', note: '4-page site' },
    { pillar: 'Timeline & Constraints', status: 'Unclear', source_quote: 'ASAP', option_a: '5-day MVP', option_b: '3-week build' },
  ],
  missing_pillars: ['Definition of Done', 'Inputs & Ownership'],
};

test('Canonical JSON is key-order invariant and SHA-256 is deterministic', () => {
  assert.equal(canonicalJson({ b: 2, a: 1 }), canonicalJson({ a: 1, b: 2 }));
  const r1 = buildCanonicalScope(SAMPLE_AUDIT, { ASAP: 'A' });
  const r2 = buildCanonicalScope(SAMPLE_AUDIT, { ASAP: 'A' });
  assert.equal(r1.scope_hash, r2.scope_hash);
  assert.equal(r1.clauses.length, 2);
});

test('HMAC decision code verifies valid choices and rejects single-char tampering', () => {
  const { scope_hash } = buildCanonicalScope(SAMPLE_AUDIT);
  const secret = '0123456789abcdef0123456789abcdef';
  const choices = { ASAP: 'A' };
  const code = signDecisionCode(secret, scope_hash, choices);

  assert.equal(verifyDecisionCode(secret, scope_hash, choices, code), true);
  // 1-char edit to choices
  assert.equal(verifyDecisionCode(secret, scope_hash, { ASAP: 'B' }, code), false);
  // 1-char edit to scope_hash
  const tamperedHash = (scope_hash[0] === 'a' ? 'b' : 'a') + scope_hash.slice(1);
  assert.equal(verifyDecisionCode(secret, tamperedHash, choices, code), false);
  // 1-char edit to code
  const tamperedCode = (code[0] === '0' ? '1' : '0') + code.slice(1);
  assert.equal(verifyDecisionCode(secret, scope_hash, choices, tamperedCode), false);
});

test('Required-terms checklist (IN & JP) flags missing written terms', () => {
  const { clauses } = buildCanonicalScope(SAMPLE_AUDIT, { ASAP: 'A' });
  const terms = evaluateRequiredTerms(clauses);
  assert.ok(terms.disclaimer.toLowerCase().includes('not legal advice'));
  const inChecks = terms.jurisdictions.find((j) => j.code === 'IN')?.checks || [];
  const jpChecks = terms.jurisdictions.find((j) => j.code === 'JP')?.checks || [];
  assert.equal(inChecks.find((c) => c.id === 'in-deliverables')?.present, true);
  assert.equal(inChecks.find((c) => c.id === 'in-inputs')?.present, false);
  assert.equal(jpChecks.find((c) => c.id === 'jp-retention')?.present, false);
});
