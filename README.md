# BriefReady — Evidence-Locked Project Brief Review & Ambiguity Auditor

Round 2 working build for the **TryHackingMe Hackathon (We Code Coders)**.

- **Live Deployment:** https://briefready-old8.onrender.com/ (Public, no sign-in required)
- **Source Repository:** https://github.com/nandhak6197-a11y/Briefready (`main` branch)
- **Team:** `BriefReady` · **Participant:** Nandha K (`nandhak123456789@gmail.com`)

---

## Run Locally in Under 60 Seconds

Requires **Node.js `>=20`** (zero external npm dependencies):

```bash
git clone https://github.com/nandhak6197-a11y/Briefready.git
cd Briefready
npm start            # serves http://localhost:4700
npm test             # runs 21 automated tests (Span-Lock, PII, Audit, Contradictions, Risk)
```

### Optional LLM Mode (2-Key Groq Failover)
Copy `.env.example` to `.env` and add your Groq API keys:
```env
GROQ_API_KEYS=gsk_your_first_key,gsk_your_second_key
```
Default model: `qwen/qwen3.8-27b` (via Groq OpenAI-compatible API). If Key 1 rate-limits or fails, the server automatically rotates to Key 2, and falls back cleanly to the deterministic rule engine if offline.

---

## Architecture (7-Layer Evidence-Locked Pipeline)

| Layer | File | Responsibility |
|---|---|---|
| **1. Input & PII Guard** | `lib/pii.js` | Masks emails & phone numbers before any LLM call or audit pass |
| **2. Extractor + Skeptic** | `lib/llm.js` | 2-pass schema-constrained extraction across 5 Universal Delivery Pillars + Two-Builder Test (Option A / B) |
| **3. Pattern Backstop** | `lib/patterns.js` | Curated ambiguity pattern scanner merged before verification |
| **4. Deterministic Fallback** | `lib/audit.js` | Pure-code rule engine & Blocker-ranked client question composer |
| **5. Span-Lock Gate** | `lib/spanlock.js` | Pure-code verbatim & whitespace-normalised quote verifier; downgrades fabricated quotes |
| **6. HTTP & Deduplication** | `server/server.js` | Zero-dependency HTTP server (`GET /api/health`, `POST /api/audit`), 2-key failover, substring dedup |
| **7. Review UI** | `public/index.html` | 3-column Confirmed/Unclear/Missing grid, editable Draft Brief & Deliverables Checklist, Copy/Export |

### Round 3 Foundation Modules (Tested in `tests/round4.test.js`)
- `lib/threads.js` — Cross-message reply merge & unit-normalised contradiction detection (`2 weeks` vs `14d`, `50k` vs `50,000`)
- `lib/risk.js` — Pre-quote Scope Risk Score (`0–100`)
- `lib/benchmark.js` — 5-probe seeded corpus benchmark (`H1–H5` all passing)

---

## Verification

- `npm test`: **21/21 tests passing** (`tests/audit.test.js` 7/7 + `tests/round4.test.js` 14/14)
- `node -e "import('./lib/benchmark.js').then(m => console.log(m.runBenchmark().all_pass))"`: `true` (5/5 probes)
- Live Render health check: `GET https://briefready-old8.onrender.com/api/health` → `{"ok":true,"llm_configured":true}`
