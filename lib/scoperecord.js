/**
 * BriefReady — Phase 2 (Round 3): Integrity-Checked Scope Snapshot.
 *
 * Canonicalises confirmed + resolved A/B scope clauses into a deterministic JSON
 * payload, hashes with SHA-256, checks accidental edits with HMAC-SHA256,
 * and maps pillar coverage to optional drafting prompts in lib/terms.json.
 *
 * Note: Lightweight accidental-edit integrity check only — does NOT prove
 * identity, non-repudiation, e-signature validity, or legal compliance.
 */

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TERMS_PATH = join(fileURLToPath(new URL('.', import.meta.url)), 'terms.json');
const TERMS_DATA = JSON.parse(readFileSync(TERMS_PATH, 'utf8'));

/** Deterministic JSON stringification with sorted object keys. */
function canonicalJson(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

function sha256Hex(input) {
  return createHash('sha256').update(String(input), 'utf8').digest('hex');
}

function hmacSha256Hex(secret, message) {
  return createHmac('sha256', String(secret)).update(String(message), 'utf8').digest('hex');
}

/** Build canonical scope object & clause-to-evidence annex from audit + resolved A/B choices. */
function buildCanonicalScope(audit, resolvedChoices = {}) {
  const items = Array.isArray(audit?.items) ? audit.items : [];
  const clauses = [];
  for (const it of items) {
    if (it.status === 'Confirmed' && it.span_locked !== false) {
      clauses.push({
        pillar: it.pillar,
        status: 'Confirmed',
        summary: it.note || it.source_quote,
        source_quote: it.source_quote,
      });
    } else if (it.status === 'Unclear' && it.source_quote) {
      const choice = resolvedChoices[it.source_quote];
      if (choice === 'A' || choice === 'B') {
        clauses.push({
          pillar: it.pillar,
          status: `Resolved (${choice})`,
          summary: choice === 'A' ? (it.option_a || 'Option A') : (it.option_b || 'Option B'),
          source_quote: it.source_quote,
        });
      }
    }
  }
  const canonical = {
    version: 1,
    clauses,
    missing_pillars: Array.isArray(audit?.missing_pillars) ? [...audit.missing_pillars].sort() : [],
  };
  const scope_hash = sha256Hex(canonicalJson(canonical));
  return { canonical, scope_hash, clauses };
}

/** Sign client's A/B choices + scope_hash with the fragment secret. */
function signDecisionCode(secret, scopeHash, choices) {
  const payload = canonicalJson({ scope_hash: scopeHash, choices: choices || {} });
  return hmacSha256Hex(secret, payload).slice(0, 32);
}

/** Constant-time verification of a client's decision code against scopeHash + choices. */
function verifyDecisionCode(secret, scopeHash, choices, code) {
  if (!secret || !scopeHash || !code) return false;
  const expected = signDecisionCode(secret, scopeHash, choices);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(String(code).trim().toLowerCase(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Check which required written terms (India & Japan) are still missing from confirmed clauses. */
function evaluateRequiredTerms(clauses = []) {
  const coveredPillars = new Set(clauses.map((c) => c.pillar));
  return {
    disclaimer: TERMS_DATA.disclaimer,
    jurisdictions: TERMS_DATA.jurisdictions.map((j) => ({
      code: j.code,
      name: j.name,
      source: j.source,
      checks: j.terms.map((t) => ({
        id: t.id,
        pillar: t.pillar,
        label: t.label,
        present: coveredPillars.has(t.pillar),
      })),
    })),
  };
}

export {
  TERMS_DATA,
  canonicalJson,
  sha256Hex,
  hmacSha256Hex,
  buildCanonicalScope,
  signDecisionCode,
  verifyDecisionCode,
  evaluateRequiredTerms,
};
