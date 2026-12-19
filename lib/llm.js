/**
 * BriefReady — Stage 1+2 LLM pipeline (Extractor -> Adversarial Skeptic).
 * Uses OpenAI-compatible chat completions API when BRIEFREADY_LLM_KEY is set.
 * Schema-constrained via JSON-mode prompt + strict validation; on any failure
 * the caller falls back to the deterministic scanner.
 */

const EXTRACTOR_SYSTEM = `You are the Extractor stage of BriefReady, an evidence-locked brief auditor.
Map the client's project request across exactly these 5 pillars:
1. Deliverable Artifact
2. Functional Scope
3. Inputs & Ownership
4. Timeline & Constraints
5. Definition of Done

Return STRICT JSON only:
{"items":[{"pillar":"<one of the 5>","status":"Confirmed","source_quote":"<EXACT verbatim substring of the client text in original script/romanisation>","gloss":"<optional English translation if quote is non-English/code-mixed, else empty>","note":"<short>"}]}

RULES:
- Every item MUST carry source_quote copied character-for-character from the client text (preserve Hinglish/Tanglish/non-English words verbatim). Never translate inside source_quote.
- Put any English translation in the separate "gloss" field (unverified translation).
- STRICT NEGATIVE RULE FOR "Confirmed" (ZERO-GUESSING GATE): NEVER mark a finding as "Confirmed" if its verbatim quote contains ANY vague, subjective, or open-ended qualifier without a concrete number, exact date, or binary deliverable:
  * Budget vagueness: "flexible", "open", "reasonable", "cheap", "TBD", "we can discuss", "depends", "around" (without a concrete range)
  * Timeline vagueness: "ASAP", "urgent", "soon", "maybe next month", "whenever", "fast", "quick", "no rush"
  * Scope/design vagueness: "modern", "clean", "simple", "premium", "killer", "like Uber", "best", "everything", "standard"
- A finding in "Timeline & Constraints" may ONLY be "Confirmed" if the quote contains an explicit numeric budget/currency (e.g. "₹35,000", "$2,500") OR an explicit date/duration (e.g. "Dec 20", "2 weeks", "by Jan 15"). Otherwise mark it "Unclear".
- If a pillar has no explicit statement, omit it (the Missing check runs separately).`;

const SKEPTIC_SYSTEM = `You are the Adversarial Skeptic stage of BriefReady.
You receive (a) the original client text and (b) the Extractor's JSON items.
Apply the Two-Builder Test: "Could two skilled builders read this phrase and build two incompatible deliverables?"

Return STRICT JSON only:
{"items":[{"pillar":"...","status":"Confirmed|Unclear|Missing","source_quote":"<exact verbatim substring in original script/romanisation or empty>","gloss":"<optional English gloss if code-mixed/non-English>","label":"...","option_a":"...","option_b":"...","note":"..."}]}

RULES:
- Keep explicit, unambiguous facts (e.g., "work well on phones", "I'll send you photos", "Dec 20", "₹35,000", "2 weeks", or a clearly named binary deliverable/feature) as Confirmed.
- STRICT NEGATIVE RULE FOR "Confirmed" (ZERO-GUESSING GATE): NEVER classify a finding as "Confirmed" if its verbatim quote contains ANY vague, subjective, or open-ended qualifier without a concrete number, exact date, or binary deliverable.
  * ALWAYS downgrade budget vagueness ("flexible", "open", "reasonable", "cheap", "TBD", "we can discuss", "depends", "around" without a range), timeline vagueness ("ASAP", "urgent", "soon", "maybe next month", "whenever", "fast", "quick", "no rush"), and scope/design vagueness ("modern", "clean", "simple", "premium", "killer", "like Uber", "best", "everything", "standard", "simple sa", "nalla") to "Unclear".
  * A finding in "Timeline & Constraints" may ONLY be "Confirmed" if the quote contains an explicit numeric budget/currency (e.g. "₹35,000", "$2,500") OR an explicit date/duration (e.g. "Dec 20", "2 weeks", "by Jan 15").
- Preserve source_quote in its original script/romanisation so Span-Lock matches the raw input; put translations in "gloss" only.
- When in doubt, classify as "Unclear" and provide option_a and option_b: two concrete divergent interpretations.
- source_quote must be an exact substring of the client text or empty string. Never invent quotes.`;

const VAGUE_TERM_REGEX =
  /\b(flexible|tbd|tba|maybe|asap|urgent|soon|whenever|approx(?:imately)?|reasonable|cheap|open(?:[- ]ended)?|depends|discuss(?:\s+later)?|we\s+can\s+discuss|no\s+rush|fast|quick(?:ly)?|next\s+(?:week|month|quarter)|modern|simple|clean|premium|killer|best|everything|standard|like\s+uber|jaldi|fatafat|turant|seekiram|udane|nalla|simple\s+sa|achha\s+sa|badiya|konjam|clean\s+sa)\b/i;

const CONCRETE_CONSTRAINT_REGEX =
  /(?:₹|rs\.?|inr|\$|usd|€|eur|£|gbp)\s?\d[\d,]*(?:\.\d{1,2})?(?:\s?(?:k|l|lac|lakhs?|cr|crores?))?\b|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:k|l|lac|lakhs?|cr|crores?|inr|usd|eur|gbp|rupees|dollars)\b|\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s*\d{4})?\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:,?\s*\d{4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b|\b\d+\s*(?:business\s+)?(?:days?|weeks?|months?)\b/i;

/**
 * Zero-Guessing Gate (post-check guardrail):
 * Downgrades any "Confirmed" finding containing vague qualifiers without a concrete
 * number/date, and enforces explicit numeric budget or date/duration on Timeline & Constraints.
 */
function enforceConfirmedGuardrail(findings = []) {
  return (findings || []).map((f) => {
    if (!f || f.status !== 'Confirmed') return f;
    const quote = String(f.source_quote ?? f.quote ?? '').trim();
    const hasVagueTerm = VAGUE_TERM_REGEX.test(quote);
    const hasConcreteValue = CONCRETE_CONSTRAINT_REGEX.test(quote);
    const hasAroundWithoutRange = /\baround\b/i.test(quote) && !/\d[\d,]*\s*(?:k|l|m)?\s*(?:-|–|to)\s*\d/i.test(quote);

    if ((hasVagueTerm || hasAroundWithoutRange) && !hasConcreteValue) {
      return {
        ...f,
        status: 'Unclear',
        option_a: f.option_a || 'Option A: Agree on a specific target number, date, or reference standard in writing.',
        option_b: f.option_b || 'Option B: Keep flexible with a capped time-and-materials range before kickoff.',
        note: f.note
          ? `${f.note} (Auto-downgraded: contains vague qualifier)`
          : 'Auto-downgraded from Confirmed: contains vague qualifier without concrete value.',
      };
    }

    if (f.pillar === 'Timeline & Constraints' && !hasConcreteValue) {
      return {
        ...f,
        status: 'Unclear',
        option_a: f.option_a || 'Option A: Lock an exact calendar date and numeric budget cap in writing.',
        option_b: f.option_b || 'Option B: Define a phased milestone duration (e.g., 2-week MVP) with a budget range.',
        note: 'Auto-downgraded: Timeline & Constraints requires an explicit date, duration, or numeric budget.',
      };
    }

    return f;
  });
}

function parseJsonObject(raw) {
  const txt = String(raw || '').trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(txt);
  } catch {
    const start = txt.indexOf('{');
    const end = txt.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(txt.slice(start, end + 1));
    }
    throw new Error('LLM returned non-JSON content');
  }
}

function extractResponseText(data) {
  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    return data.output_text;
  }
  if (Array.isArray(data?.output)) {
    for (const item of data.output) {
      if (item?.type === 'message' && Array.isArray(item.content)) {
        const part = item.content.find((c) => typeof c?.text === 'string' && c.text.trim());
        if (part) return part.text;
      }
    }
  }
  return data?.choices?.[0]?.message?.content || '';
}

function buildLLMRequest(systemPrompt, userContent, cfg, { stream = false, jsonMode = false } = {}) {
  const base = cfg.baseUrl.replace(/\/$/, '');
  const isResponses = cfg.apiStyle === 'responses' || cfg.provider === 'adaption';
  const url = isResponses ? `${base}/responses` : `${base}/chat/completions`;
  const payload = isResponses
    ? {
        model: cfg.model,
        instructions: systemPrompt,
        input: userContent,
        temperature: 0,
        ...(stream ? { stream: true } : {}),
      }
    : {
        model: cfg.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0,
        ...(stream ? { stream: true } : jsonMode ? { response_format: { type: 'json_object' } } : {}),
      };
  return { url, isResponses, payload };
}

async function callLLMText(systemPrompt, userContent, cfg, opts = {}) {
  const { url, payload } = buildLLMRequest(systemPrompt, userContent, cfg, { stream: false, jsonMode: Boolean(opts.jsonMode) });
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(cfg.timeoutMs ?? 25000),
  });
  if (!res.ok) {
    throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  const content = extractResponseText(data);
  if (!content) throw new Error('LLM returned empty content');
  return content;
}

/**
 * Stream tokens from Adaption Responses API or OpenAI-compatible Chat Completions SSE.
 * Calls onDelta({ type: 'reasoning' | 'text', delta }) as chunks arrive.
 */
async function callLLMStream(systemPrompt, userContent, cfg, onDelta) {
  const { url, isResponses, payload } = buildLLMRequest(systemPrompt, userContent, cfg, { stream: true, jsonMode: false });
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(cfg.streamTimeoutMs ?? Math.max(cfg.timeoutMs ?? 25000, 35000)),
  });
  if (!res.ok) {
    throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  if (!res.body) {
    const fallback = await callLLMText(systemPrompt, userContent, cfg);
    onDelta?.({ type: 'text', delta: fallback });
    return fallback;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let fullText = '';

  const processBlock = (block) => {
    const lines = block.split(/\r?\n/);
    let eventName = '';
    const dataLines = [];
    for (const line of lines) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    const raw = dataLines.join('\n');
    if (!raw || raw === '[DONE]') return;
    let obj;
    try { obj = JSON.parse(raw); } catch { return; }
    const kind = eventName || obj?.type || '';

    if (isResponses) {
      if (kind === 'response.reasoning_text.delta' && typeof obj.delta === 'string') {
        onDelta?.({ type: 'reasoning', delta: obj.delta });
      } else if (kind === 'response.output_text.delta' && typeof obj.delta === 'string') {
        fullText += obj.delta;
        onDelta?.({ type: 'text', delta: obj.delta });
      } else if (kind === 'response.output_text.done' && !fullText && typeof obj.text === 'string') {
        fullText = obj.text;
        onDelta?.({ type: 'text', delta: obj.text });
      } else if (kind === 'response.completed' && !fullText) {
        const doneText = extractResponseText(obj.response || obj);
        if (doneText) {
          fullText = doneText;
          onDelta?.({ type: 'text', delta: doneText });
        }
      }
    } else {
      const delta = obj?.choices?.[0]?.delta?.content;
      if (typeof delta === 'string' && delta) {
        fullText += delta;
        onDelta?.({ type: 'text', delta });
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) buf += decoder.decode(value, { stream: !done });
    const parts = buf.split(/\r?\n\r?\n/);
    buf = done ? '' : (parts.pop() || '');
    for (const part of parts) {
      if (part.trim()) processBlock(part);
    }
    if (done) {
      if (buf.trim()) processBlock(buf);
      break;
    }
  }

  if (!fullText) throw new Error('LLM stream returned empty content');
  return fullText;
}

async function callLLM(systemPrompt, userContent, cfg) {
  const content = await callLLMText(systemPrompt, userContent, cfg, { jsonMode: true });
  return parseJsonObject(content);
}

function validateItems(parsed) {
  const items = Array.isArray(parsed?.items) ? parsed.items : [];
  return items
    .filter((it) => it && typeof it === 'object' && typeof it.pillar === 'string')
    .map((it) => ({
      pillar: it.pillar,
      status: ['Confirmed', 'Unclear', 'Missing'].includes(it.status) ? it.status : 'Unclear',
      source_quote: typeof it.source_quote === 'string' ? it.source_quote : '',
      gloss: typeof it.gloss === 'string' && it.gloss.trim() ? it.gloss.trim() : undefined,
      label: typeof it.label === 'string' ? it.label : '',
      option_a: typeof it.option_a === 'string' ? it.option_a : undefined,
      option_b: typeof it.option_b === 'string' ? it.option_b : undefined,
      note: typeof it.note === 'string' ? it.note : '',
      detection: 'llm-pipeline',
    }));
}

/**
 * Full adversarial pipeline: Extractor -> Skeptic.
 * Throws on any failure so the server can fall back deterministically.
 */
async function llmAudit(text, cfg, onProgress) {
  onProgress?.({ stage: 'extractor' });
  const extracted = await callLLM(EXTRACTOR_SYSTEM, text, cfg);
  const extractedItems = validateItems(extracted);
  onProgress?.({ stage: 'skeptic', extracted: extractedItems.length });
  const skeptical = await callLLM(
    SKEPTIC_SYSTEM,
    `CLIENT TEXT:\n"""\n${text}\n"""\n\nEXTRACTOR ITEMS:\n${JSON.stringify(extractedItems)}`,
    cfg
  );
  onProgress?.({ stage: 'spanlock' });
  return enforceConfirmedGuardrail(validateItems(skeptical));
}

export {
  llmAudit,
  callLLM,
  callLLMText,
  callLLMStream,
  parseJsonObject,
  enforceConfirmedGuardrail,
  VAGUE_TERM_REGEX,
  CONCRETE_CONSTRAINT_REGEX,
};