import test from 'node:test';
import assert from 'node:assert/strict';
import { maskPII } from '../lib/pii.js';
import { scanPatterns } from '../lib/patterns.js';
import { spanLockGate } from '../lib/spanlock.js';
import { runCodeMixBenchmark } from '../lib/benchmark.js';

test('Best-effort person-name PII masking redacts context-anchored names', () => {
  const input = "Hi, I'm Rahul Sharma. Email me at rahul@example.com. Regards, Priya";
  const masked = maskPII(input);
  assert.ok(masked.includes('[NAME]'));
  assert.ok(!masked.includes('Rahul Sharma'));
  assert.ok(!masked.includes('Priya'));
  assert.ok(masked.includes('[EMAIL]'));
});

test('Code-mixed Hinglish & Tanglish quotes stay in original romanisation and pass Span-Lock', () => {
  const hinglish = 'Bhai ek simple sa website jaldi bana do.';
  const tanglish = 'Enakku nalla website seekiram venum.';
  const hHits = scanPatterns(hinglish);
  const tHits = scanPatterns(tanglish);

  assert.ok(hHits.some((h) => h.source_quote.toLowerCase() === 'jaldi'));
  assert.ok(hHits.some((h) => h.source_quote.toLowerCase() === 'simple sa'));
  assert.ok(tHits.some((t) => t.source_quote.toLowerCase() === 'seekiram'));
  assert.ok(tHits.some((t) => t.source_quote.toLowerCase() === 'nalla'));

  const locked = spanLockGate(hinglish, hHits);
  assert.ok(locked.every((x) => x.span_locked === true));
});

test('0/25/50/75% code-mixed benchmark maintains 100% grounded-quote precision and ambiguity recall', () => {
  const bm = runCodeMixBenchmark();
  assert.equal(bm.all_span_locked, true);
  assert.equal(bm.levels.length, 4);
  for (const lvl of bm.levels) {
    assert.equal(lvl.grounded_precision, 1);
    assert.equal(lvl.ambiguity_recall, 1);
  }
});
