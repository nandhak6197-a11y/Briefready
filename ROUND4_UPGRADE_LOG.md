# Round 4 Upgrade Log — BriefReady

Date: 2026-12-08

## What changed

### 1. Contradiction detection now actually works (`lib/threads.js`)
- Added `normalizeValue(key, raw)` — canonicalizes values before comparison:
  - `50k` → `50000`, `50,000` → `50000` (comma-stripping + k/M suffix expansion)
  - `2 weeks` → `14d`, `1 month` → `30d` (duration → days)
- Tightened the deadline regex to capture `\d+ (day|week|month)s?` reliably, and added an `in|within|for` trigger so "done in 2 weeks" is captured.
- Result: the "50 WhatsApp messages" judge question is now answerable — conflicting deadlines/budgets/pages across a thread are flagged with normalized values and message indexes.

### 2. New module: scope-creep risk scoring (`lib/risk.js`)
- `scopeCreepRisk(text, { missing_pillars, contradiction_keys })` → `{ risk: 0-100, level: low|medium|high, signals: [...] }`
- Deterministic O(n) scan: vague-language hits, missing pillars, contradictions, text length.
- Verified: vague brief scores strictly higher risk than crisp brief.

### 3. New test suite: `tests/round4.test.js`
- 14 assertions covering contradiction detection, value normalization, risk scoring, deterministic stability, PII masking, span-lock downgrade.
- **Result: 14 pass, 0 fail.**

## Honest limitations (do not overclaim to judges)
- Contradiction detection is regex-based, not semantic — it catches numeric/duration conflicts, not paraphrased meaning shifts.
- Competitor table statuses remain `public-pages-only` except the LLM baseline row; do not claim verified competitive advantage until hands-on tested.
- No LLM configured — everything runs in deterministic fallback mode (reproducible, which is good for demo).