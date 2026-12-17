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
- Only mark Confirmed when the text explicitly states it. Never infer.
- If a pillar has no explicit statement, omit it (the Missing check runs separately).`;

const SKEPTIC_SYSTEM = `You are the Adversarial Skeptic stage of BriefReady.
You receive (a) the original client text and (b) the Extractor's JSON items.
Apply the Two-Builder Test: "Could two skilled builders read this phrase and build two incompatible deliverables?"

Return STRICT JSON only:
{"items":[{"pillar":"...","status":"Confirmed|Unclear|Missing","source_quote":"<exact verbatim substring in original script/romanisation or empty>","gloss":"<optional English gloss if code-mixed/non-English>","label":"...","option_a":"...","option_b":"...","note":"..."}]}

RULES:
- Keep explicit, unambiguous facts (e.g., "work well on phones", "I'll send you photos", or a clearly named deliverable/feature) as Confirmed.
- Preserve source_quote in its original script/romanisation so Span-Lock matches the raw input; put translations in "gloss" only.
- Downgrade to Unclear ONLY when a phrase is subjective ("modern", "clean", "simple sa", "nalla"), unbounded ("ASAP", "jaldi", "seekiram"), or hides major branching implementation choices ("online order form").
- For every Unclear item provide option_a and option_b: two concrete divergent interpretations.
- source_quote must be an exact substring of the client text or empty string. Never invent quotes.`;

async function callLLM(systemPrompt, userContent, cfg) {
  const res = await fetch(cfg.baseUrl.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: 0,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(cfg.timeoutMs ?? 30000),
  });
  if (!res.ok) {
    throw new Error(`LLM HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('LLM returned empty content');
  return JSON.parse(content);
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
async function llmAudit(text, cfg) {
  const extracted = await callLLM(EXTRACTOR_SYSTEM, text, cfg);
  const extractedItems = validateItems(extracted);
  const skeptical = await callLLM(
    SKEPTIC_SYSTEM,
    `CLIENT TEXT:\n"""\n${text}\n"""\n\nEXTRACTOR ITEMS:\n${JSON.stringify(extractedItems)}`,
    cfg
  );
  return validateItems(skeptical);
}

export { llmAudit };