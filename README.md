# BriefReady — Evidence-Locked Project Brief Review & Scope Protection

Final Round 3 working product for the **BriefReady Project Brief Review** track (**TryHackingMe Hackathon / We Code Coders**).

- **Source Repository:** https://github.com/nandhak6197-a11y/Briefready (`main` branch)
- **Live / Demo Host:** https://briefready-old8.onrender.com/ (or local `http://localhost:4700`)
- **80-Second Product Walkthrough Video:** https://briefready-old8.onrender.com/#demo ([direct MP4 stream](https://briefready-old8.onrender.com/demo-walkthrough.mp4) · `public/demo-walkthrough.mp4`)
- **Team & Contributor:** `BriefReady` · **Sole Contributor:** Nandha K (`nandhak123456789@gmail.com`)

---

## Problem & Expected Outcome

Freelancers and small teams routinely receive informal project requests over WhatsApp, chat, or email that omit page counts, core features, client-provided assets, deadlines, or completion criteria (`"Build a modern website for my bakery ASAP"`). Guessing those blanks silently creates costly scope creep later.

BriefReady turns one pasted request into an **evidence-locked draft brief & deliverables checklist** without presenting assumptions as facts:
1. Displays the original request alongside the audit (`Span-Lock Source Spotlight` with client-side & server-side PII masking).
2. Separates requirements across **5 Universal Delivery Pillars** (`Deliverable Artifact`, `Functional Scope`, `Inputs & Ownership`, `Timeline & Constraints`, `Definition of Done`).
3. Labels every point **Confirmed**, **Unclear** (split into concrete **Option A / Option B** choices), or **Missing** (`[To be confirmed]`), locking confirmed claims to exact verbatim quotes via the pure-code **Span-Lock Gate**.
4. Produces an editable **Draft Brief & Deliverables Checklist** plus a Blocker-first **Client Questions** message ready to copy or export (`.md` / `.json`).

---

## Run Locally in Under 60 Seconds

Requires **Node.js `>=20`** (zero external npm runtime dependencies):

```bash
git clone https://github.com/nandhak6197-a11y/Briefready.git
cd Briefready
npm start            # serves http://localhost:4700
npm test             # runs automated unit & integration tests
```

### Optional LLM Inference Configuration
Without `.env`, BriefReady runs fully offline on its **Deterministic Span-Lock + Rule Engine**. To enable live adversarial LLM extraction & SSE streaming, copy `.env.example` to `.env` and configure an API key:

```env
ADAPTION_API_KEY=pt_your_api_key_here
ADAPTION_MODEL=qwen4-35b-a3b
ADAPTION_FALLBACK_MODELS=deepseek-v4.1-flash-1017,nemotron-SEA-LION-v4.8-120b-a12b
```

If multiple keys or fallback models are configured (`ADAPTION_FALLBACK_MODELS`, `ADAPTION_API_KEYS`, `GROQ_API_KEYS`, `OPENAI_API_KEY`), `server/server.js` fails over automatically and falls back cleanly to the deterministic engine on any timeout or error.

---

## End-to-End Product Workflow

1. **Landing Showcase (`/`):** Interactive Live Brief Review stepper (`#how`), **80-second Product Walkthrough player (`#demo`)** with chapter jump pills (`Hero & Auth`, `Brief Audit`, `Visualize & Resizer`, `Scope Guard`, `Open-World Tanglish`, `Scope Record`), End-to-End Workflow (`#pipeline`), trust summary (`#why`), and Light/Dark theme switch.
2. **Demo & Account Auth (`/login`, `/signup`):** One-click Demo Autofill (`demo@briefready.app` / `BriefReady@2026`), HMAC-signed session tokens (`lib/auth.js`), and a personalized welcome screen (`#welcomeSplash`).
3. **Brief Audit Workspace:** Paste raw WhatsApp/email text -> local PII guard masks `[EMAIL]`, `[PHONE]`, `[URL]`, and context-anchored `[NAME]` (preserving explicit dates) -> SSE pipeline runs `PII Guard -> Extractor -> Two-Builder Skeptic -> Span-Lock Gate -> Zero-Guessing Gate` -> inspect 3-column findings (auto-scrolled into view, explicit `confirmed` counts per pillar, readiness formula breakdown, and AI vs. deterministic code attribution), hover quotes in Source Spotlight, edit Draft Brief, copy/export Client Questions.
4. **Visualize Agent Workspace:** Conversational + brief-auditing assistant with internal 3-way intent routing (`chat` | `task` | `project`), view-switch vs. new-audit separation, 5-layer live-video cube status indicator, formatted Markdown streaming (with XSS-safe HTML tables), OG-colored attachment chips with real `POST /api/extract` parsing (PDF/DOCX/TXT/MD/CSV/JSON) plus **lazy client-side on-device image OCR** (`tesseract.js@5` for `PNG`/`JPG`/`WEBP` screenshots with local PII masking before send), sticky **Live Scope Canvas** with **3 data-driven view tabs** (**`Scope Map`** balanced layout, **`Risk Matrix`** 3×3 Impact × Uncertainty grid, **`Dependencies`** dynamic SVG DAG), **`Auto | Wide | Hide`** controls (with smooth left-to-right hide), and a **draggable split resizer** (`#vizSplitResizer`, `localStorage`-persisted, double-click reset, keyboard arrow support).
5. **Scope Suite:**
   - **Scope Guard (`POST /api/scope-guard`):** Checks mid-project follow-up messages against locked clauses (`Covered`, `Not covered`, `Needs decision`), calculates **Risk Buffer (0–100)** from contradiction, dependency, timeline, and effort signals, drafts an editable **Change-Order Reply**, and tracks billed vs. absorbed hours in the local **Hours Ledger**.
   - **Open-World Intake (`GET /api/benchmark`):** Evaluates romanised Hinglish/Tanglish briefs across a **4-level regression suite (`0/25/50/75%`)** plus **7 adversarial held-out stress cases** (slang, typos, negation, deferred pricing, fuzzy deadlines, and 2 LLM-only implicit semantic probes) achieving **100% Span-Lock precision** and **71% deterministic regex recall** while honestly reporting remaining semantic blind spots (author-written regression + stress suite, not an external third-party eval dataset).
   - **Scope Snapshot (formerly Scope Record):** Hashes confirmed clauses with Web Crypto `SHA-256`, generates a stateless `#record=` client **Option A/B confirmation link** (`HMAC-SHA256` accidental-edit check only — not identity proof, e-signature, or legal non-repudiation), and includes a **collapsed-by-default** *Common Freelance Contract Prompts* drawer (`General` baseline default + optional `India` and `Japan` presets, strictly non-legal drafting aids).

---

## Architecture

| Module | File | Responsibility |
|---|---|---|
| **Attachment Extractor** | `lib/extract.js` | Zero-dependency local extraction for PDF (plain & `FlateDecode`), DOCX, TXT, MD, CSV, and JSON (`POST /api/extract`) with PII masking & honest OCR-needed flags |
| **Input & PII Guard** | `lib/pii.js` | Masks emails, phones, URLs, and context-anchored names (`[EMAIL]`, `[PHONE]`, `[URL]`, `[NAME]`) locally & pre-inference while preserving explicit calendar dates |
| **LLM Pipeline** | `lib/llm.js` | Schema-constrained Extractor + Adversarial Two-Builder Skeptic + **Zero-Guessing Gate** (`enforceConfirmedGuardrail`, `qwen4-35b-a3b` primary + automatic model failover) |
| **Pattern Backstop** | `lib/patterns.js` | Deterministic ambiguity pattern scanner (`modern`, `simple`, `ASAP`, `jaldi`, `seekiram`, etc.) |
| **Deterministic Engine** | `lib/audit.js` | Zero-API rule engine across 5 delivery pillars + explicit date / INR / USD budget extraction + Blocker-first question composer |
| **Span-Lock Gate** | `lib/spanlock.js` | Exact & whitespace-normalised substring verifier; downgrades any ungrounded quote |
| **Thread Merge & Conflicts** | `lib/threads.js` | Merges string or `{ text }` threads & detects normalized unit conflicts (`2 weeks` vs `14d`, `50k` vs `50,000`) |
| **Risk Scoring & Benchmarks** | `lib/risk.js`, `lib/benchmark.js` | Pre-quote risk scoring (`0–100`) & seeded + Hinglish/Tanglish benchmark harness |
| **Scope Guard & Sign-Off** | `lib/scopeguard.js`, `lib/scoperecord.js` | Mid-project change-control verdict, quote buffer, change-order generator & IN/JP checklist |
| **Auth & HTTP Server** | `lib/auth.js`, `server/server.js` | Zero-dependency Node HTTP server (`>=20`) with SSE streaming & multi-key failover |
| **Web UI** | `public/index.html`, `public/login.html`, `public/signup.html` | Accessible Light/Dark workspace, Visualize split canvas, Scope Suite, stateless `#record=` viewer |

---

## The Three Major Improvements Delivered (Post-Round 2)

1. **Visualize Workspace & Intent-Aware Streaming (`POST /api/visualize`)**: Added SSE streaming with internal `chat` / `task` / `project` intent classification so greetings stay conversational without fake `0%` audits, grounded questions preserve active Scope Records, and full briefs reveal an animated sticky `Live Scope Canvas` (`Auto | Wide | Hide` layout controls, XSS-safe Markdown, and a 5-layer live-video cube processing indicator).
2. **Mid-Project Scope Guard, Hours Ledger & Tamper-Evident Scope Record**: Added `evaluateScopeGuard` with multi-factor `Risk Buffer` scoring, editable Change-Order replies, local Billed/Absorbed Hours Ledger, Web Crypto `SHA-256` Scope Records, and stateless `#record=` client A/B `HMAC-SHA256` sign-off links with IN/JP required-terms checks.
3. **Open-World Reliability, Privacy & UX Polish**: Added context-anchored `[NAME]` masking, verified Hinglish/Tanglish verbatim quote retention across `0–75%` code-mixing, normalized plain-string and `{ text }` message conflict detection in `lib/threads.js`, smooth page/tab transitions, right/left-to-right shimmer feedback, and full Light/Dark theme parity.

---

## Evidence of Testing & Reliability

- **`npm test` (`E:\briefready`):**
  - **31/31** `node --test tests/*.test.js` assertions passing (`audit.test.js`, `auth.test.js`, `guardrail.test.js`, `openworld.test.js`, `round4.test.js`, `round5.test.js`, `scopeguard.test.js`), covering Span-Lock, fabricated-quote downgrade, **Zero-Guessing Gate**, explicit date/INR/USD extraction, PDF/DOCX/JSON extraction & corrupt-file resilience, auth HMAC, PII redaction, 0–75% Hinglish/Tanglish regression + **adversarial stress cases exposing regex blind spots**, Scope Guard deadlines/buffers, and SHA-256/HMAC integrity checks.
  - Includes **14/14** assertions passing inside `tests/round4.test.js` (contradiction detection, unit normalization, risk scoring, deterministic stability).
- **End-to-End API & Browser QA:** Verified live against `http://localhost:4700` across `/api/health`, `/api/audit` (deterministic + live `qwen4-35b-a3b` SaaS & Tanglish custom briefs), `/api/scope-guard` (deadline contradiction + hidden dependency risk buffer), `/api/visualize` (`chat` / `project` routing + draggable `#vizSplitResizer` + `Auto | Wide | Hide` persistence), `/api/extract`, `/api/audit-thread`, `/api/benchmark`, and `/api/auth/login`, in both Light (alabaster) and Dark (obsidian) anodized themes.

---

## Privacy, Security, Accessibility & Responsible Design

- **Local-First PII Protection:** Emails, phone numbers, and signature/greeting names are redacted client-side in `public/index.html` and server-side in `lib/pii.js` before inference.
- **Anti-Hallucination Guardrail (`Span-Lock Gate`):** Model outputs cannot invent requirements—any item whose `source_quote` fails verbatim/whitespace-normalised matching against the masked input is automatically downgraded rather than marked `Confirmed`.
- **Stateless Verification & Minimal Data Retention:** `#record=` sign-off secrets remain inside the URL fragment (never transmitted to the server), verified client-side with Web Crypto `SHA-256` and `HMAC-SHA256`.
- **Accessibility & UI Craft:** Semantic heading hierarchy (`h1` -> `h2` -> `h3`), keyboard shortcuts (`Ctrl+Enter`, `Ctrl+L`, `Esc`), `aria-label` controls, `prefers-reduced-motion` support, and calibrated high-contrast Light/Dark palettes.

---

## Known Limitations & Future Roadmap

### Known Limitations
- **Contradiction Detection Scope:** `lib/threads.js` normalizes numeric durations, budgets, and page counts via regex rather than catching purely paraphrased semantic contradictions when no LLM pass is invoked.
- **Scanned PDFs & Voice Notes:** Image screenshots (`PNG`/`JPG`/`WEBP`) now run **on-device client-side OCR** (`tesseract.js@5`, lazy-loaded on upload, PII-masked locally before sending) while text-selectable PDFs, DOCX, TXT, MD, CSV, and JSON files are parsed server-side by zero-dependency `lib/extract.js`. Scanned/image-only PDFs and audio voice notes still honestly report `needs_ocr: true` / require pasted text.
- **Client-Side Persistence:** User session tokens, visualize history, and the Hours Ledger use browser `localStorage` rather than a multi-user cloud database.
- **Legal Disclaimer:** Scope Record is an evidence-alignment aid and makes no claim of binding legal validity or statutory e-signature compliance.

### Realistic Roadmap
- Server/client OCR & structured PDF parser for attached WhatsApp screenshots and SOW documents.
- Optional database-backed team workspaces with shareable live project threads and audit history.
- Webhook/import adapters for Slack, email threads, and Notion briefs while preserving local-first PII redaction.

---

## Submission Integrity & External Services Disclosure

- **Contributor:** **Nandha K** — Problem analysis, architecture design, full-stack implementation (`lib/`, `server/`, `public/`), automated test suites (`tests/`), and end-to-end verification.
- **External APIs, Models & Services:**
  - AI inference via **`qwen4-35b-a3b`** (`ADAPTION_API_KEY`, Responses API) with optional failover support for Groq/OpenAI-compatible keys; pure-code deterministic fallback works with zero external calls.
  - Web fonts served via Google Fonts (`Inter`, `JetBrains Mono`).
  - Lazy-loaded client-side image OCR via **`tesseract.js@5`** (jsDelivr CDN, loaded strictly on first image upload so raw screenshots never leave the user's browser; zero Node.js npm packages installed).
- **Reused Assets & AI Assistance Disclosure:** Local brand icon (`public/logo.png`) and visual loop (`public/hero-loop.mp4`) created for this project; curated pattern probes & seeded benchmarks (`lib/patterns.js`, `lib/benchmark.js`) authored for BriefReady. AI-assisted coding and QA tooling was used during implementation, CSS polish, and end-to-end test execution inside the official build window, with all architecture rules, guardrails, and test assertions reviewed and verified by the contributor.
