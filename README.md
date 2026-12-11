# BriefReady — Evidence-Locked Project Brief Review & Ambiguity Auditor

Round 2 working prototype. Built end-to-end per `BriefReady_Round1_Plan_NandhaK.pdf`.

## Run

```
cd E:\briefready
npm start            # serves http://localhost:4700
npm test             # 7 unit tests (Span-Lock Gate, audit, PII)
```

## Architecture (maps to PDF stages)

| PDF stage | File | Notes |
|---|---|---|
| Stage 0 PII masking | `lib/pii.js` | client-side regex redaction before any model call |
| Stage 1 Extractor | `lib/llm.js` | schema-constrained JSON extraction (OpenAI-compatible) |
| Stage 2 Adversarial Skeptic | `lib/llm.js` | Two-Builder Test pass |
| Stage 3 Span-Lock Gate | `lib/spanlock.js` | **pure code** — verbatim quote verification, no model can bypass |
| Stage 4 UI | `public/index.html` | split-pane, click-to-cite, status badges |
| Stage 5 Question composer | `lib/audit.js` | blocker-ranked A/B questions |
| Stage 6 Fallback | `lib/audit.js` | deterministic rule scanner when no LLM key |
| Stage 7 Readiness | `lib/audit.js` | confirmed pillars / 5 |

## LLM mode

Set `BRIEFREADY_LLM_KEY` (and optionally `BRIEFREADY_LLM_URL`, `BRIEFREADY_LLM_MODEL`)
then restart. Without a key the app runs in deterministic-fallback mode — fully functional.

## Complexity (honest)

- Span-Lock verification: O(n·m) per quote (n = text length, m = quote length); linear scan per quote.
- Audit pipeline: O(T) time, O(T) space per brief; 0 or 2 LLM calls per brief.
- No compute bottlenecks; I/O-bound on LLM when configured.