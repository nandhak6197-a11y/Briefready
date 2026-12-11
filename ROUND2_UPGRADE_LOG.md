# BriefReady — Round 2 Upgrade Log (Nandha K)

Date: 2026-12-08 (night session). This log records the Round 2 additions made
on top of the Round 1 plan (`BriefReady_Round1_Plan_NandhaK.pdf`).

## Round 2 additions (this session)

1. **Curated Ambiguity Pattern Library** (`lib/patterns.js`)
   - 8 deterministic ambiguity classes (vague adjectives, deadline words,
     "etc.", "and more", "TBD", "modern/clean/professional", "user-friendly",
     "responsive", "SEO-ready") as a deterministic backstop for the
     Two-Builder Test. Addresses weakness #2 from the Round 1 analysis.
   - Wired into the audit pipeline: pattern findings merge with scanner items
     BEFORE the Span-Lock Gate, so they cannot bypass verification.

2. **Benchmark harness** (`lib/benchmark.js` + `GET /api/benchmark`)
   - 5-brief corpus (bakery-vague, well-specified, buzzword-only, empty,
     injection) with expected readiness ranges.
   - Pre-registered hypotheses H1–H5 verified live: all 5 PASS.
   - This is the seed of the 20-brief Round 2 benchmark commitment; the
     corpus grows as real briefs arrive.

3. **Server upgrades** (`server/server.js`)
   - New endpoint `GET /api/benchmark` (live hypothesis report).
   - Audit response now includes `pattern_classes` and `pattern_hits`.

## Verified receipts (2026-12-08 ~23:07 IST)

- `node --check` clean on server.js, patterns.js, benchmark.js.
- Unit tests: 7/7 PASS (Span-Lock precision, fabricated-quote downgrade,
  whitespace normalisation, pillar detection, stability, PII masking,
  empty input).
- Live API smoke: bakery brief → readiness 1/5, 10 items, 7 questions,
  3 pattern hits, PII masked.
- Live benchmark: all_pass=true, H1–H5 all true, corpus_size=5,
  every brief within expected readiness range.
- Server restarted as job job_20261208_230612_a01169 (pid 22148, port 4700).

## Round 3 roadmap (from the PDF + analysis — not yet built)

- Multi-thread / voice brief ingestion (50 WhatsApp messages scenario).
- Real competitor free-tier comparison screenshots (ScopeMaster, Wethos,
  Bonsai) for judge-facing differentiation.
- 20-brief benchmark expansion with 2–3 buzzword-free real client briefs.
- Peer feedback log (3–5 testers).
- Vercel deployment with live URL.

## Complexity (honest)

- Pattern scan: O(T · p) where T = text length, p = 8 patterns (regex, linear).
- Benchmark: O(c · T) for c corpus briefs; deterministic, no model calls.
- Span-Lock: O(n · m) per quote; unchanged.
- Overall pipeline remains I/O-bound on the LLM when configured; fully
  deterministic and O(T) when not.