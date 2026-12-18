import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateScopeGuard } from '../lib/scopeguard.js';

const LOCKED = [
  { id: 1, pillar: 'Deliverable Artifact', source_quote: '4-page bakery website', text: '4-page bakery website' },
  { id: 2, pillar: 'Functional Scope', source_quote: 'contact form and photo gallery', text: 'contact form and photo gallery' },
  { id: 3, pillar: 'Timeline & Constraints', source_quote: 'due in 2 weeks', text: 'due in 2 weeks' },
];

test('Not covered follow-up computes exact rate x hours change order and quote buffer', async () => {
  const res = await evaluateScopeGuard({
    locked_clauses: LOCKED,
    followup_text: 'Can you also add user login and Stripe checkout?',
    rate_per_hour: 1000,
    estimated_hours: 5,
    use_llm: false,
  });
  assert.equal(res.verdict, 'Not covered');
  assert.ok(res.change_order_reply.includes('5000'));
  assert.ok(res.quote_buffer.items.some((i) => i.factor.includes('Hidden technical dependency')));
  assert.ok(res.quote_buffer.risk_score >= 30);
  assert.notEqual(res.quote_buffer.risk_level, 'low');
});

test('Covered follow-up cites matching locked clause verbatim', async () => {
  const res = await evaluateScopeGuard({
    locked_clauses: LOCKED,
    followup_text: 'Update the contact form and photo gallery layout',
    use_llm: false,
  });
  assert.equal(res.verdict, 'Covered');
  assert.equal(res.span_locked, true);
  assert.equal(res.cited_clause?.source_quote, 'contact form and photo gallery');
});

test('Unit-normalised deadline contradiction flips Covered/follow-up to Not covered', async () => {
  const res = await evaluateScopeGuard({
    locked_clauses: LOCKED,
    followup_text: 'Actually this is due in 5 days',
    use_llm: false,
  });
  assert.equal(res.verdict, 'Not covered');
  assert.ok(res.contradictions.some((c) => c.key === 'deadline'));
});

test('Equivalent deadline units (2 weeks vs 14 days) produce zero contradiction', async () => {
  const res = await evaluateScopeGuard({
    locked_clauses: LOCKED,
    followup_text: 'Confirming this is due in 14 days for the contact form and photo gallery',
    use_llm: false,
  });
  assert.equal(res.contradictions.length, 0);
});

test('PII in follow-up message is masked before processing', async () => {
  const res = await evaluateScopeGuard({
    locked_clauses: LOCKED,
    followup_text: 'Email me at client@example.com about adding a blog',
    use_llm: false,
  });
  assert.equal(res.pii_masked, true);
  assert.ok(res.masked_followup.includes('[EMAIL]'));
});

test('Major scope creep (GPS + wallet + 4-day deadline + 12h) produces high risk buffer', async () => {
  const res = await evaluateScopeGuard({
    locked_clauses: LOCKED,
    followup_text: 'Add live GPS tracking and a subscription wallet, launch on a 4-day deadline.',
    rate_per_hour: 1200,
    estimated_hours: 12,
    use_llm: false,
  });
  assert.equal(res.verdict, 'Not covered');
  assert.ok(res.quote_buffer.risk_score >= 60, `Expected high score, got ${res.quote_buffer.risk_score}`);
  assert.equal(res.quote_buffer.risk_level, 'high');
});
