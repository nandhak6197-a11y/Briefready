/**
 * BriefReady — server entrypoint. Zero-dependency Node HTTP server.
 * Endpoints:
 *   GET  /            -> static UI (public/)
 *   POST /api/audit   -> { text, use_llm? } -> full audit result
 *   GET  /api/health  -> { ok, llm_configured }
 */

import http from 'node:http';
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spanLockGate } from '../lib/spanlock.js';
import { deterministicAudit, extractTimelineConstraintsFallback, PILLARS } from '../lib/audit.js';
import { maskPII } from '../lib/pii.js';
import { llmAudit, callLLMText, callLLMStream, enforceConfirmedGuardrail } from '../lib/llm.js';
import { extractTextFromFile } from '../lib/extract.js';
import { scanPatterns, AMBIGUITY_CLASSES } from '../lib/patterns.js';
import { runBenchmark, runCodeMixBenchmark } from '../lib/benchmark.js';
import { mergeThread, scanContradictions } from '../lib/threads.js';
import { competitorTable } from '../lib/competitors.js';
import { evaluateScopeGuard } from '../lib/scopeguard.js';
import { TERMS_DATA } from '../lib/scoperecord.js';
import { signupUser, loginUser, googleLoginUser, verifyToken } from '../lib/auth.js';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT || 4700);
const MAX_INPUT = 10000; // chars, per spec

// Load local .env if present (never committed to git)
try {
  const envRaw = readFileSync(join(ROOT, '.env'), 'utf8');
  for (const line of envRaw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
} catch { /* no local .env */ }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
};

function llmConfigs() {
  const rawPool = [
    ...(process.env.ADAPTION_API_KEYS || '').split(','),
    process.env.ADAPTION_API_KEY,
    process.env.BRIEFREADY_LLM_KEY,
    process.env.OPENAI_API_KEY,
    ...(process.env.GROQ_API_KEYS || '').split(','),
    process.env.GROQ_API_KEY,
    process.env.GROQ_API_KEY_2,
  ].map((s) => (s || '').trim()).filter(Boolean);
  const uniqueKeys = [...new Set(rawPool)];
  const primaryAdaptionModel = (process.env.ADAPTION_MODEL || 'qwen4-35b-a3b').trim();
  const fallbackAdaptionModels = (process.env.ADAPTION_FALLBACK_MODELS ?? 'deepseek-v4.1-flash-1017,nemotron-SEA-LION-v4.8-120b-a12b')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m && m !== primaryAdaptionModel);
  const configs = [];
  for (const apiKey of uniqueKeys) {
    const isAdaption = apiKey.startsWith('pt_');
    const isGroq = apiKey.startsWith('gsk_');
    const timeoutMs = Number(process.env.BRIEFREADY_LLM_TIMEOUT_MS || 25000);
    if (isAdaption) {
      const baseUrl = process.env.ADAPTION_BASE_URL || 'https://api.prod.adaptionlabs.ai/api/v1';
      for (const model of [primaryAdaptionModel, ...fallbackAdaptionModels]) {
        configs.push({ apiKey, provider: 'adaption', apiStyle: 'responses', baseUrl, model, timeoutMs });
      }
    } else {
      configs.push({
        apiKey,
        provider: isGroq ? 'groq' : 'openai',
        apiStyle: 'chat',
        baseUrl: process.env.BRIEFREADY_LLM_BASE || (isGroq ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1'),
        model: process.env.BRIEFREADY_LLM_MODEL || (isGroq ? 'qwen/qwen3.8-27b' : 'gpt-4o-mini'),
        timeoutMs,
      });
    }
  }
  return configs;
}
function llmConfig() { return llmConfigs()[0] || null; }

function startSSE(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const timer = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      clearInterval(timer);
      return;
    }
    try { res.write(': keepalive\n\n'); } catch { clearInterval(timer); }
  }, 12000);
  timer.unref?.();
  res.on('close', () => clearInterval(timer));
  return () => clearInterval(timer);
}

function sendSSE(res, event, data) {
  if (res.writableEnded || res.destroyed) return;
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch { /* client disconnected */ }
}

function wantsStream(req, body, url) {
  return (
    url?.searchParams?.get('stream') === '1' ||
    body?.stream === true ||
    String(req.headers?.accept || '').includes('text/event-stream')
  );
}

function json(res, code, body, headOnly = false) {
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(headOnly ? undefined : payload);
}

async function readBody(req, limitBytes = 200_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > limitBytes) {
        settled = true;
        req.pause();
        reject(new Error('payload too large'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function runAuditPipeline(text, useLlm = true, onProgress = null) {
  onProgress?.({ stage: 'pii', label: 'Masking PII locally…' });
  const masked = maskPII(text);
  const pii_masked = masked !== text;

  // Stage 1+2: LLM adversarial pipeline with multi-key failover; deterministic fallback otherwise.
  let items = null;
  let mode = 'deterministic-fallback';
  let llm_error = null;
  let provider = null;
  let model = null;
  const cfgs = llmConfigs();
  const pipelineStartedAt = Date.now();
  const MAX_PIPELINE_LLM_BUDGET_MS = 45000;
  if (cfgs.length && useLlm !== false) {
    for (const cfg of cfgs) {
      if (Date.now() - pipelineStartedAt > MAX_PIPELINE_LLM_BUDGET_MS) break;
      try {
        items = await llmAudit(masked, cfg, (ev) => onProgress?.({ ...ev, provider: cfg.provider, model: cfg.model }));
        mode = 'llm-adversarial';
        provider = cfg.provider;
        model = cfg.model;
        llm_error = null;
        break;
      } catch (err) {
        llm_error = String(err.message || err).slice(0, 300);
        items = null;
      }
    }
  }
  if (!items) {
    onProgress?.({ stage: 'extractor', provider: 'deterministic' });
    const det = deterministicAudit(masked);
    items = det.items;
  }

  onProgress?.({ stage: 'spanlock', label: 'Verifying Span-Lock verbatim quotes…' });
  // Deterministic Two-Builder ambiguity pattern library + explicit date/duration/budget backstop merged before Span-Lock Gate.
  const patternFindings = scanPatterns(masked);
  const explicitConstraints = extractTimelineConstraintsFallback(masked).filter((it) => it.status === 'Confirmed');
  items = [...items, ...patternFindings, ...explicitConstraints];

  // Stage 3: Span-Lock Gate — deterministic, cannot be bypassed.
  // Stage 3b: Zero-Guessing Gate — blocks vague qualifiers & ungrounded Timeline & Constraints from Confirmed.
  const isPureContactPiiQuote = (rawQuote) => {
    const q = String(rawQuote || '').trim();
    if (!q) return false;
    if (!/\[(?:EMAIL|PHONE|NAME|URL)\]/i.test(q)) return false;
    const stripped = q
      .replace(/\[(?:EMAIL|PHONE|NAME|URL)\]/gi, ' ')
      .replace(/\b(?:contact|email|e-?mail|phone|mobile|mob|tel|call|reach|message|msg|dm|whatsapp|my|me|at|is|on|and|or|name|number|details|hi|hello|hey|regards|thanks|thank\s+you|cheers|from|signed|client)\b/gi, ' ')
      .replace(/[^a-z0-9\u0900-\u097f\u0b80-\u0bff]+/gi, ' ')
      .trim();
    return stripped.length === 0;
  };
  const cleanGloss = (rawQuote, rawGloss) => {
    const g = String(rawGloss || '').trim();
    if (!g) return undefined;
    const normStr = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f\u0b80-\u0bff]+/gi, ' ').trim();
    if (normStr(g) === normStr(rawQuote)) return undefined;
    if (isPureContactPiiQuote(g)) return undefined;
    return g;
  };
  const formatOptionFragment = (opt) => {
    const s = String(opt || '').replace(/^Option\s+[AB]\s*:\s*/i, '').trim().replace(/\.$/, '');
    if (!s) return '';
    if (/^(?:[A-Z]{2,}|I(?:['’\s]|$)|iOS\b|SaaS\b|OAuth\b|WhatsApp\b|Stripe\b|Razorpay\b|Figma\b)/.test(s)) {
      return s;
    }
    return s.charAt(0).toLowerCase() + s.slice(1);
  };

  const rawLocked = enforceConfirmedGuardrail(spanLockGate(masked, items))
    .filter((it) => !(it.status !== 'Missing' && isPureContactPiiQuote(it.source_quote)))
    .map((it) => ({ ...it, gloss: cleanGloss(it.source_quote, it.gloss) }));

  // Deduplicate findings across ALL pillars by (status, overlapping quote), preferring canonical 5 pillars & richer options.
  const score = (x) =>
    (PILLARS.includes(x.pillar) ? 4 : 0) +
    (x.option_a && x.option_b ? 2 : 0) +
    (x.note ? 1 : 0);
  const deduped = [];
  for (const it of rawLocked) {
    const q = String(it.source_quote || '').trim().toLowerCase();
    const idx = deduped.findIndex((prev) => {
      if (prev.status !== it.status) return false;
      const pq = String(prev.source_quote || '').trim().toLowerCase();
      if (!q && !pq) return prev.pillar === it.pillar;
      if (prev.pillar === it.pillar) {
        return q && pq && (q === pq || q.includes(pq) || pq.includes(q));
      }
      return q && pq && q === pq;
    });
    if (idx === -1) {
      deduped.push(it);
    } else if (score(it) > score(deduped[idx]) || (score(it) === score(deduped[idx]) && q.length < String(deduped[idx].source_quote || '').trim().length)) {
      deduped[idx] = it;
    }
  }

  // Resolve cross-status conflicts (exact or substring overlap): if a span is flagged Unclear, do not also list it Confirmed.
  const unclearQuotes = deduped
    .filter((it) => it.status === 'Unclear' && it.source_quote)
    .map((it) => String(it.source_quote).trim().toLowerCase());
  const resolved = deduped.filter((it) => {
    if (it.status !== 'Confirmed') return true;
    const q = String(it.source_quote || '').trim().toLowerCase();
    if (!q) return true;
    return !unclearQuotes.some((uq) => q === uq || q.includes(uq) || uq.includes(q));
  });

  // Readiness counts strictly Confirmed pillars. Only truly UNMENTIONED pillars (0 Confirmed AND 0 Unclear) go into Missing.
  const confirmedPillarSet = new Set(
    resolved
      .filter((it) => it.status === 'Confirmed' && it.span_locked !== false)
      .map((it) => it.pillar)
  );
  const unclearPillarSet = new Set(
    resolved
      .filter((it) => it.status === 'Unclear' && it.source_quote)
      .map((it) => it.pillar)
  );
  const missingPillars = PILLARS.filter((p) => !confirmedPillarSet.has(p));
  const notMentionedPillars = PILLARS.filter((p) => !confirmedPillarSet.has(p) && !unclearPillarSet.has(p));
  const unclearOnlyPillars = PILLARS.filter((p) => !confirmedPillarSet.has(p) && unclearPillarSet.has(p));

  const seenMissingPillars = new Set();
  const locked = resolved.filter((it) => {
    if (it.status !== 'Missing') return true;
    if (!notMentionedPillars.includes(it.pillar)) return false;
    if (seenMissingPillars.has(it.pillar)) return false;
    seenMissingPillars.add(it.pillar);
    return true;
  });
  // Emit Missing card ONLY for truly unmentioned pillars (never duplicate pillars that already have Unclear cards).
  const existingMissing = new Set(locked.filter((it) => it.status === 'Missing').map((it) => it.pillar));
  for (const p of notMentionedPillars) {
    if (!existingMissing.has(p)) {
      locked.push({
        pillar: p,
        status: 'Missing',
        source_quote: '',
        span_locked: true,
        note: 'Not mentioned — to be confirmed',
      });
    }
  }

  // Stage 7: readiness + question ranking (recomputed from locked items).
  const pillarCounts = Object.fromEntries(PILLARS.map((p) => [p, 0]));
  for (const it of locked) {
    if (it.status === 'Confirmed' && it.span_locked && pillarCounts[it.pillar] !== undefined) {
      pillarCounts[it.pillar] += 1;
    }
  }
  const confirmedPillars = PILLARS.filter((p) => pillarCounts[p] > 0);
  const readiness = confirmedPillars.length;

  const ASK = {
    'Deliverable Artifact': 'What exactly should be delivered? (e.g. number of pages or screens)',
    'Functional Scope': 'Which features must it have at launch?',
    'Inputs & Ownership': 'Who will provide the text, images and logo?',
    'Timeline & Constraints': 'What is the deadline, and is there a budget range?',
    'Definition of Done': 'How will you decide the work is finished? How many revision rounds?',
  };
  const questions = [];
  for (const p of notMentionedPillars) {
    questions.push({
      rank: p === 'Deliverable Artifact' || p === 'Timeline & Constraints' ? 'Blocker' : 'Scope-Shaper',
      pillar: p,
      question: ASK[p] || `Please confirm the ${p.toLowerCase()}.`,
    });
  }
  const seen = new Set();
  for (const it of locked) {
    if (it.status === 'Unclear' && it.source_quote && !seen.has(it.source_quote.toLowerCase())) {
      seen.add(it.source_quote.toLowerCase());
      questions.push({
        rank: 'Scope-Shaper',
        pillar: it.pillar,
        quote: it.source_quote,
        question: it.option_a && it.option_b
          ? `You said "${it.source_quote}". Do you mean ${formatOptionFragment(it.option_a)}, or ${formatOptionFragment(it.option_b)}?`
          : `What do you mean by "${it.source_quote}"? Could you give an example?`,
      });
    }
  }

  return {
    mode,
    provider,
    model,
    llm_error,
    pii_masked,
    masked_text: masked,
    readiness,
    readiness_pct: Math.round((readiness / 5) * 100),
    pillars: pillarCounts,
    missing_pillars: missingPillars,
    not_mentioned_pillars: notMentionedPillars,
    unclear_only_pillars: unclearOnlyPillars,
    items: locked,
    questions,
    input_chars: text.length,
    pattern_classes: AMBIGUITY_CLASSES.length,
    pattern_hits: patternFindings.length,
  };
}

async function readJsonObject(req, res, { allowEmpty = false, limitBytes = 200_000 } = {}) {
  let raw;
  try {
    raw = await readBody(req, limitBytes);
  } catch (err) {
    const isTooLarge = String(err?.message || '').includes('too large');
    json(res, isTooLarge ? 413 : 400, { error: isTooLarge ? 'payload too large' : 'request read error' });
    return null;
  }
  if (!raw.trim() && allowEmpty) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    json(res, 400, { error: 'invalid JSON body' });
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    json(res, 400, { error: 'JSON object body required' });
    return null;
  }
  return parsed;
}

function nonNegNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function handleAudit(req, res, url) {
  const body = await readJsonObject(req, res);
  if (!body) return;
  const text = String(body.text ?? '');
  if (!text.trim()) return json(res, 400, { error: 'text is required' });
  if (text.length > MAX_INPUT) {
    return json(res, 413, { error: `text exceeds ${MAX_INPUT} char limit` });
  }
  const stream = wantsStream(req, body, url);
  if (!stream) {
    const auditResult = await runAuditPipeline(text, body.use_llm !== false);
    return json(res, 200, auditResult);
  }
  const stopHeartbeat = startSSE(res);
  try {
    const auditResult = await runAuditPipeline(text, body.use_llm !== false, (ev) => sendSSE(res, 'stage', ev));
    sendSSE(res, 'done', auditResult);
  } catch (err) {
    sendSSE(res, 'error', { error: String(err.message || err) });
  } finally {
    stopHeartbeat();
    if (!res.writableEnded) res.end();
  }
}

const VIZ_AGENT_SYSTEM = `You are BriefReady's Project Scope Agent.
Write a crisp structured project assessment for a freelancer/agency lead:
- Verified Deliverables (verbatim quotes),
- Option A/B Ambiguities to clarify, and
- Critical Missing Blockers before kickoff.
RULES:
- Cite ONLY confirmed quotes, Option A/B ambiguities, and missing pillars present in the provided AUDIT JSON.
- Never invent features, timelines, or quotes not present in AUDIT JSON.
- Keep formatting clean and readable (plain short lines or simple bullets).`;

const VIZ_TASK_SYSTEM = `You are BriefReady's Task Agent.
Execute the user's exact request (e.g. list blockers, draft client email, analyze timeline/risk, compare Option A vs B) cleanly and concisely.
RULES:
- Ground every claim strictly in the provided SPAN-LOCK AUDIT JSON (and brief excerpt if included).
- Use concise bullet points or ready-to-send text. Never invent requirements or quotes not present in AUDIT JSON.`;

const VIZ_CHAT_SYSTEM = `You are BriefReady's friendly workspace assistant.
Reply concisely in 1-2 sentences. If the user greets you or asks generally what you do, explain cleanly that you can classify and audit client briefs across 5 delivery pillars, run task-based scope checks, or draft client follow-up questions. Do not invent or fabricate any client project data.`;

function detectCanvasView(prompt) {
  const low = String(prompt || '').toLowerCase();
  if (/\b(risk\s*matrix|risk\s*map|heatmap|heat\s*map|impact\s*matrix|priority\s*matrix|risk\s*grid)\b/.test(low)) return { view: 'risk', unsupported: false };
  if (/\b(dependenc(?:y|ies)|dep\s*graph|diagram|flow\s*chart|dag|node\s*graph|blockers?\s*graph|relationship)\b/.test(low)) return { view: 'deps', unsupported: false };
  if (/\b(scope\s*map|kanban|board|pillar\s*breakdown|5[- ]pillar\s*gaps?)\b/.test(low)) return { view: 'map', unsupported: false };
  if (/\b(gantt|pie\s*chart|bar\s*chart|line\s*chart|burndown|burn\s*down|timeline\s*chart|org\s*chart|erd|sequence\s*diagram|mind\s*map|chart|graph|visuali[sz]e)\b/.test(low)) {
    return { view: null, unsupported: true };
  }
  return { view: null, unsupported: false };
}

function classifyVizIntent(prompt, { hasExistingAudit = false, hasBriefText = false } = {}) {
  const p = String(prompt || '').trim();
  const lower = p.toLowerCase();
  const viewReq = detectCanvasView(p);
  if ((viewReq.view || viewReq.unsupported) && !hasBriefText) {
    return hasExistingAudit ? 'task' : 'chat';
  }
  if (!hasBriefText && !hasExistingAudit && p.length < 90) {
    if (/^(hi|hello|hey|yo|hiya|good\s*(morning|afternoon|evening)|thanks?|thank you|ok|okay|cool|nice|sup|what'?s up)[!.,\s]*$/i.test(lower)) {
      return 'chat';
    }
    if (/^(how are you|who are you|what can you do|what do you do|help|introduce yourself)\??$/i.test(lower)) {
      return 'chat';
    }
  }
  if (!hasBriefText && !p && !hasExistingAudit) return 'chat';
  if (/\b(need a|build|website|web app|mobile app|portal|dashboard|platform|bakery|tiffin|ecommerce|shop|pages|features|budget|deadline)\b/i.test(lower) && !hasExistingAudit && (hasBriefText || p.length >= 45)) {
    return 'project';
  }
  if (hasExistingAudit) {
    if (/^(hi|hello|hey|thanks?|thank you)[!.,\s]*$/i.test(lower)) return 'chat';
    return 'task';
  }
  if (/^(what|which|why|how|who|when|can you|could you|does|is this|list|show|draft|write|summarize|explain|check|compare|find|tell|give)\b/i.test(lower) || (p.includes('?') && p.length < 150)) {
    return hasBriefText ? 'task' : 'chat';
  }
  return 'project';
}

function buildVizSummaryPrompt(prompt, auditResult, briefExcerpt = '') {
  const excerptBlock = briefExcerpt ? `\n\nMASKED CLIENT BRIEF EXCERPT:\n${briefExcerpt.slice(0, 2000)}` : '';
  return `USER QUESTION / REQUEST: ${prompt}${excerptBlock}\n\nSPAN-LOCK AUDIT JSON:\n${JSON.stringify({
    readiness_pct: auditResult.readiness_pct,
    missing_pillars: auditResult.missing_pillars,
    items: (auditResult.items || []).map((i) => ({
      pillar: i.pillar,
      status: i.status,
      source_quote: i.source_quote,
      option_a: i.option_a,
      option_b: i.option_b,
      note: i.note,
    })),
    questions: (auditResult.questions || []).slice(0, 8),
  })}`;
}

function deterministicVizFallback(auditResult, intent = 'project', canvasViewInfo = null) {
  if (intent === 'chat') {
    if (canvasViewInfo?.view || canvasViewInfo?.unsupported) {
      return 'Load or paste a client brief first, then switch between Scope Map, Risk Matrix, and Dependencies in Live Scope Canvas.';
    }
    return 'Hi! Paste a client brief or attach a file for a full 5-pillar Project audit, or ask a focused Task like "list missing blockers", "risk matrix", or "dependencies".';
  }
  const items = auditResult?.items || [];
  const confirmed = items.filter((i) => i.status === 'Confirmed');
  const unclear = items.filter((i) => i.status === 'Unclear');
  const missing = auditResult?.missing_pillars || [];
  if (intent === 'task') {
    if (canvasViewInfo?.unsupported) {
      return `Showing active audit (${auditResult?.readiness_pct ?? 0}% readiness) — supported canvas views are **Scope Map**, **Risk Matrix**, and **Dependencies**. Use the tabs above the canvas to switch views.`;
    }
    const qLines = (auditResult?.questions || []).slice(0, 3).map((q, idx) => `${idx + 1}. [${q.rank}] ${q.pillar}: ${q.question}`).join('\n');
    return `Task summary (${auditResult?.readiness_pct ?? 0}% readiness):\n• Locked claims: ${confirmed.length}\n• Ambiguous items: ${unclear.length}\n• Missing blockers: ${missing.join(', ') || 'None'}\n${qLines ? `\nTop follow-up actions:\n${qLines}` : ''}`;
  }
  return `Project scope audit (${auditResult?.readiness_pct ?? 0}% readiness): ${confirmed.length} verified verbatim claim(s), ${unclear.length} Option A/B ambiguities, and ${missing.length} missing blocker pillar(s) (${missing.join(', ') || 'none'}).`;
}

async function handleVisualize(req, res, url) {
  const body = await readJsonObject(req, res);
  if (!body) return;
  const existingAudit = body.audit && Array.isArray(body.audit.items) ? body.audit : null;
  const rawText = String(body.text ?? body.brief_text ?? '');
  const rawPrompt = String(body.prompt ?? '');
  const prompt = maskPII(rawPrompt || 'Visualize 5-pillar gaps & locked scope.');
  const hasBriefText = !!rawText.trim() && rawText.trim() !== prompt.trim();
  const canvasViewInfo = detectCanvasView(prompt);
  const canvas_view = canvasViewInfo.view;
  const requestedIntent = ['chat', 'task', 'project'].includes(body.intent) ? body.intent : null;
  const intent = requestedIntent || classifyVizIntent(prompt, {
    hasExistingAudit: !!existingAudit,
    hasBriefText,
  });
  const text = rawText.trim() ? rawText : (intent === 'project' && rawPrompt.trim() ? rawPrompt : '');

  if (intent !== 'chat' && !existingAudit && !text.trim()) {
    return json(res, 400, { error: 'text or audit is required' });
  }
  if (text.length > MAX_INPUT) {
    return json(res, 413, { error: `text exceeds ${MAX_INPUT} char limit` });
  }

  const stream = wantsStream(req, body, url);
  const cfgs = llmConfigs();
  const maskedExcerpt = text ? maskPII(text) : '';
  const systemPrompt = intent === 'chat' ? VIZ_CHAT_SYSTEM : intent === 'task' ? VIZ_TASK_SYSTEM : VIZ_AGENT_SYSTEM;
  const makePromptPayload = (auditResult) =>
    intent === 'chat' ? `USER MESSAGE: ${prompt}` : buildVizSummaryPrompt(prompt, auditResult, maskedExcerpt);

  if (!stream) {
    const auditResult = intent === 'chat' ? null : (existingAudit || (await runAuditPipeline(text, body.use_llm !== false)));
    let agent_reply = null;
    if (!hasBriefText && (canvasViewInfo.view || canvasViewInfo.unsupported) && intent === 'chat') {
      agent_reply = deterministicVizFallback(null, 'chat', canvasViewInfo);
    } else if (cfgs.length && body.use_llm !== false) {
      const userContent = makePromptPayload(auditResult);
      for (const cfg of cfgs) {
        try {
          agent_reply = String(await callLLMText(systemPrompt, userContent, cfg)).trim();
          break;
        } catch {
          agent_reply = null;
        }
      }
    }
    if (!agent_reply) agent_reply = deterministicVizFallback(auditResult, intent, canvasViewInfo);
    return json(res, 200, {
      ...(auditResult || { ok: true, mode: cfgs.length && body.use_llm !== false ? 'llm-adversarial' : 'deterministic', model: cfgs[0]?.model || null }),
      intent,
      canvas_view,
      unsupported_view: canvasViewInfo.unsupported,
      qa_mode: !!existingAudit,
      agent_reply,
    });
  }

  const stopHeartbeat = startSSE(res);
  try {
    let auditResult = null;
    if (intent !== 'chat') {
      auditResult = existingAudit
        ? (sendSSE(res, 'stage', { stage: 'spanlock', label: 'Grounded on loaded Scope Record…' }), existingAudit)
        : await runAuditPipeline(text, body.use_llm !== false, (ev) => sendSSE(res, 'stage', ev));
      sendSSE(res, 'audit', { ...auditResult, intent, canvas_view, unsupported_view: canvasViewInfo.unsupported, qa_mode: !!existingAudit });
    }

    let agent_reply = '';
    if (!hasBriefText && (canvasViewInfo.view || canvasViewInfo.unsupported) && intent === 'chat') {
      agent_reply = deterministicVizFallback(null, 'chat', canvasViewInfo);
      sendSSE(res, 'delta', { delta: agent_reply });
    } else if (cfgs.length && body.use_llm !== false) {
      sendSSE(res, 'stage', { stage: 'streaming', provider: cfgs[0].provider, model: cfgs[0].model, intent });
      const userContent = makePromptPayload(auditResult);
      const streamStart = Date.now();
      for (const cfg of cfgs) {
        if (Date.now() - streamStart > 40000) break;
        let streamedText = '';
        try {
          const full = await callLLMStream(systemPrompt, userContent, cfg, (ev) => {
            if (ev.type === 'reasoning') {
              sendSSE(res, 'stage', { stage: 'reasoning', provider: cfg.provider, model: cfg.model });
            } else if (ev.type === 'text' && ev.delta) {
              streamedText += ev.delta;
              sendSSE(res, 'delta', { delta: ev.delta });
            }
          });
          agent_reply = String(streamedText || full).trim();
          break;
        } catch {
          agent_reply = '';
        }
      }
    }
    if (!agent_reply) {
      agent_reply = deterministicVizFallback(auditResult, intent, canvasViewInfo);
      sendSSE(res, 'delta', { delta: agent_reply });
    }
    const baseOut = auditResult || { ok: true, mode: cfgs.length && body.use_llm !== false ? 'llm-adversarial' : 'deterministic', model: cfgs[0]?.model || null };
    sendSSE(res, 'done', { ...baseOut, intent, canvas_view, unsupported_view: canvasViewInfo.unsupported, qa_mode: !!existingAudit, agent_reply });
  } catch (err) {
    sendSSE(res, 'error', { error: String(err.message || err) });
  } finally {
    stopHeartbeat();
    if (!res.writableEnded) res.end();
  }
}

/** Round 3: multi-thread ingestion — merge a message thread, audit the merge,
 *  and report cross-message contradictions (e.g. two different deadlines). */
async function handleAuditThread(req, res) {
  const payload = await readJsonObject(req, res, { allowEmpty: true });
  if (!payload) return;
  const messages = Array.isArray(payload.messages) ? payload.messages.slice(0, 100) : [];
  if (messages.length === 0) return json(res, 400, { error: 'messages[] required' });
  const { merged, message_count, spans } = mergeThread(messages);
  if (merged.length > MAX_INPUT * 2) {
    return json(res, 413, { error: `merged thread exceeds ${MAX_INPUT * 2} char limit` });
  }
  const masked = maskPII(merged);
  const det = deterministicAudit(masked);
  const patternFindings = scanPatterns(masked);
  const locked = enforceConfirmedGuardrail(spanLockGate(masked, [...det.items, ...patternFindings]));
  const contradictions = scanContradictions(messages);
  json(res, 200, {
    mode: 'thread-merge',
    message_count,
    merged_chars: masked.length,
    spans,
    contradictions,
    readiness: det.readiness,
    readiness_pct: Math.round((det.readiness / 5) * 100),
    missing_pillars: det.missing_pillars,
    items: locked,
    questions: det.questions,
    pattern_hits: patternFindings.length,
  });
}

async function handleScopeGuard(req, res) {
  const body = await readJsonObject(req, res);
  if (!body) return;
  const followup_text = String(body.followup_text ?? '');
  if (!followup_text.trim()) return json(res, 400, { error: 'followup_text is required' });
  if (followup_text.length > MAX_INPUT) {
    return json(res, 413, { error: `followup_text exceeds ${MAX_INPUT} char limit` });
  }
  const result = await evaluateScopeGuard({
    locked_clauses: Array.isArray(body.locked_clauses) ? body.locked_clauses.slice(0, 100) : [],
    followup_text,
    rate_per_hour: nonNegNum(body.rate_per_hour),
    estimated_hours: nonNegNum(body.estimated_hours),
    use_llm: body.use_llm === true,
    llm_configs: llmConfigs(),
  });
  return json(res, 200, result);
}

async function handleAuthSignup(req, res) {
  const body = await readJsonObject(req, res);
  if (!body) return;
  const out = signupUser(body);
  return json(res, out.status, out.ok ? { token: out.token, user: out.user } : { error: out.error });
}

async function handleAuthLogin(req, res) {
  const body = await readJsonObject(req, res);
  if (!body) return;
  const out = loginUser(body);
  return json(res, out.status, out.ok ? { token: out.token, user: out.user } : { error: out.error });
}

async function handleAuthGoogle(req, res) {
  const body = await readJsonObject(req, res, { allowEmpty: true });
  if (!body) return;
  const out = googleLoginUser(body);
  return json(res, out.status, { token: out.token, user: out.user });
}

function handleAuthMe(req, res, headOnly = false) {
  const hdr = String(req.headers.authorization || '');
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
  const claims = verifyToken(token);
  if (!claims) return json(res, 401, { error: 'Unauthorized' }, headOnly);
  return json(res, 200, { user: { id: claims.sub, name: claims.name, email: claims.email, role: claims.role } }, headOnly);
}

async function serveStatic(req, res, urlPath) {
  const headOnly = req.method === 'HEAD';
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath === '/' ? '/index.html' : urlPath);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end(headOnly ? undefined : 'bad request');
  }
  const filePath = normalize(join(PUBLIC, decodedPath));
  const publicPrefix = PUBLIC.endsWith(sep) ? PUBLIC : PUBLIC + sep;
  if (filePath !== PUBLIC && !filePath.startsWith(publicPrefix)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end(headOnly ? undefined : 'forbidden');
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end(headOnly ? undefined : 'not found');
    }
    const ext = extname(filePath).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    const isMedia = ['.mp4', '.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext);
    const cacheControl = isMedia ? 'public, max-age=3600' : 'no-cache';
    const total = info.size;
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        let start = m[1] ? Number(m[1]) : 0;
        let end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (!m[1] && m[2]) {
          const suffix = Number(m[2]);
          start = Math.max(0, total - suffix);
          end = total - 1;
        }
        if (start <= end && start < total) {
          const chunkLen = end - start + 1;
          res.writeHead(206, {
            'Content-Type': mime,
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkLen,
            'Cache-Control': cacheControl,
          });
          if (headOnly) return res.end();
          const rs = createReadStream(filePath, { start, end });
          rs.on('error', () => { if (!res.writableEnded) res.end(); });
          return rs.pipe(res);
        }
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        return res.end();
      }
    }
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': total,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
    });
    if (headOnly) return res.end();
    const rs = createReadStream(filePath);
    rs.on('error', () => { if (!res.writableEnded) res.end(); });
    rs.pipe(res);
  } catch {
    if (res.headersSent) return;
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end(headOnly ? undefined : 'not found');
  }
}

async function handleExtract(req, res) {
  const body = await readJsonObject(req, res, { limitBytes: 14_500_000 });
  if (!body) return;
  const filename = String(body.filename || '');
  const mimeType = String(body.mime_type || body.mime || '');
  const b64 = String(body.content_base64 || '');
  if (!b64) return json(res, 400, { error: 'content_base64 is required' });
  let buffer;
  try {
    buffer = Buffer.from(b64, 'base64');
  } catch {
    return json(res, 400, { error: 'invalid base64 payload' });
  }
  if (buffer.length > 10 * 1024 * 1024) {
    return json(res, 413, { error: 'file exceeds 10 MB limit' });
  }
  const out = extractTextFromFile({ filename, mimeType, buffer });
  return json(res, out.ok ? 200 : 415, out);
}

const server = http.createServer(async (req, res) => {
  res.on('error', () => {});
  let url;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    return json(res, 400, { error: 'malformed request URL' });
  }
  const isReadMethod = req.method === 'GET' || req.method === 'HEAD';
  const headOnly = req.method === 'HEAD';
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'GET, HEAD, POST, OPTIONS' });
      return res.end();
    }
    if (req.method === 'POST' && url.pathname === '/api/extract') return await handleExtract(req, res);
    if (req.method === 'POST' && url.pathname === '/api/audit') return await handleAudit(req, res, url);
    if (req.method === 'POST' && url.pathname === '/api/visualize') return await handleVisualize(req, res, url);
    if (isReadMethod && url.pathname === '/api/benchmark') {
      return json(res, 200, { ...runBenchmark(), codemix: runCodeMixBenchmark() }, headOnly);
    }
    if (isReadMethod && url.pathname === '/api/competitors') {
      return json(res, 200, { competitors: competitorTable() }, headOnly);
    }
    if (req.method === 'POST' && url.pathname === '/api/audit-thread') {
      return await handleAuditThread(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/scope-guard') {
      return await handleScopeGuard(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/auth/signup') return await handleAuthSignup(req, res);
    if (req.method === 'POST' && url.pathname === '/api/auth/login') return await handleAuthLogin(req, res);
    if (req.method === 'POST' && url.pathname === '/api/auth/google') return await handleAuthGoogle(req, res);
    if (isReadMethod && url.pathname === '/api/auth/me') return handleAuthMe(req, res, headOnly);
    if (isReadMethod && url.pathname === '/login') return await serveStatic(req, res, '/login.html');
    if (isReadMethod && url.pathname === '/signup') return await serveStatic(req, res, '/signup.html');
    if (isReadMethod && url.pathname === '/api/terms') {
      return json(res, 200, TERMS_DATA, headOnly);
    }
    if (isReadMethod && url.pathname === '/api/health') {
      const cfg = llmConfig();
      return json(res, 200, {
        ok: true,
        llm_configured: !!cfg,
        provider: cfg?.provider || 'deterministic',
        model: cfg?.model || null,
        pillars: PILLARS,
      }, headOnly);
    }
    if (isReadMethod) return await serveStatic(req, res, url.pathname);
    res.writeHead(405, { 'Content-Type': 'text/plain', Allow: 'GET, HEAD, POST, OPTIONS' });
    res.end('method not allowed');
  } catch (err) {
    console.error('[BriefReady] Request error:', err?.stack || err);
    if (!res.headersSent && !res.writableEnded) {
      json(res, 500, { error: String(err?.message || err) }, headOnly);
    } else if (!res.writableEnded) {
      try { res.end(); } catch {}
    }
  }
});

server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.on('clientError', (_err, socket) => {
  if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
});
process.on('unhandledRejection', (err) => {
  console.error('[BriefReady] Unhandled rejection:', err);
});
process.on('uncaughtException', (err) => {
  console.error('[BriefReady] Uncaught exception:', err);
});

server.listen(PORT, () => {
  console.log(`BriefReady listening on http://localhost:${PORT} (LLM ${llmConfig() ? 'configured' : 'not configured — deterministic fallback mode'})`);
});