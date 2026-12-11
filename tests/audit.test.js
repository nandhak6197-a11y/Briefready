/**
 * BriefReady test suite — node --test (zero deps).
 * Covers: Span-Lock Gate (H1/H2), deterministic audit, PII masking, API smoke.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, locateQuote, spanLockGate } from '../lib/spanlock.js';
import { deterministicAudit } from '../lib/audit.js';
import { maskPII } from '../lib/pii.js';

const SAMPLE = 'I need a modern website for my bakery. It should look professional and clean. Please deliver ASAP. Contact john@example.com or call +91 98765 43210.';

test('H1: verbatim quotes lock to exact spans', () => {
  const items = [
    { pillar: 'Deliverable Artifact', status: 'Confirmed', source_quote: 'modern website' },
    { pillar: 'Timeline & Constraints', status: 'Confirmed', source_quote: 'ASAP' },
  ];
  const locked = spanLockGate(SAMPLE, items);
  assert.equal(locked[0].span_locked, true);
  assert.equal(locked[1].span_locked, true);
  assert.equal(SAMPLE.slice(locked[0].span_start, locked[0].span_end), 'modern website');
});

test('H2: fabricated quote is downgraded, never Confirmed', () => {
  const items = [
    { pillar: 'Timeline & Constraints', status: 'Confirmed', source_quote: 'deliver by next friday' },
  ];
  const locked = spanLockGate(SAMPLE, items);
  assert.equal(locked[0].span_locked, false);
  assert.notEqual(locked[0].status, 'Confirmed');
});

test('whitespace normalisation still locks quotes with different spacing', () => {
  const items = [{ pillar: 'Functional Scope', status: 'Confirmed', source_quote: 'look   professional' }];
  const locked = normalise(SAMPLE) && spanLockGate(SAMPLE, items);
  assert.equal(locked[0].span_locked, true);
});

test('deterministic audit finds pillars and missing ones', () => {
  const out = deterministicAudit(SAMPLE);
  const pillars = new Set(out.items.map((i) => i.pillar));
  assert.ok(pillars.has('Deliverable Artifact'));
  assert.ok(pillars.has('Timeline & Constraints'));
  assert.ok(out.missing_pillars.includes('Definition of Done'));
  assert.ok(out.readiness >= 1 && out.readiness <= 5);
});

test('deterministic audit is stable (same input -> same output)', () => {
  const a = JSON.stringify(deterministicAudit(SAMPLE));
  const b = JSON.stringify(deterministicAudit(SAMPLE));
  assert.equal(a, b);
});

test('PII masking redacts email and phone', () => {
  const masked = maskPII('email john@example.com phone +91 98765 43210 site https://x.com');
  assert.ok(masked.includes('[EMAIL]'));
  assert.ok(masked.includes('[PHONE]'));
  assert.ok(masked.includes('[URL]'));
  assert.ok(!masked.includes('john@example.com'));
});

test('empty input yields missing-pillar items only', () => {
  const out = deterministicAudit('   ');
  assert.equal(out.readiness, 0);
  assert.equal(out.missing_pillars.length, 5);
});