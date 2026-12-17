/**
 * BriefReady — server entrypoint. Zero-dependency Node HTTP server.
 * Endpoints:
 *   GET  /            -> static UI (public/)
 *   POST /api/audit   -> { text, use_llm? } -> full audit result
 *   GET  /api/health  -> { ok, llm_configured }
 */

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spanLockGate } from '../lib/spanlock.js';
import { deterministicAudit, PILLARS } from '../lib/audit.js';
import { maskPII } from '../lib/pii.js';
import { llmAudit } from '../lib/llm.js';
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
    process.env.BRIEFREADY_LLM_KEY,
    process.env.OPENAI_API_KEY,
    ...(process.env.GROQ_API_KEYS || '').split(','),
    process.env.GROQ_API_KEY,
    process.env.GROQ_API_KEY_2,
  ].map((s) => (s || '').trim()).filter(Boolean);
  const uniqueKeys = [...new Set(rawPool)];
  return uniqueKeys.map((apiKey) => {
    const isGroq = apiKey.startsWith('gsk_');
    return {
      apiKey,
      provider: isGroq ? 'groq' : 'openai',
      baseUrl: process.env.BRIEFREADY_LLM_BASE || (isGroq ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1'),
      model: process.env.BRIEFREADY_LLM_MODEL || (isGroq ? 'qwen/qwen3.8-27b' : 'gpt-4o-mini'),
      timeoutMs: Number(process.env.BRIEFREADY_LLM_TIMEOUT_MS || 30000),
    };
  });
}
function llmConfig() { return llmConfigs()[0] || null; }

function json(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readBody(req, limitBytes = 200_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limitBytes) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleAudit(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return json(res, 400, { error: 'invalid JSON body' });
  }
  const text = String(body.text ?? '');
  if (!text.trim()) return json(res, 400, { error: 'text is required' });
  if (text.length > MAX_INPUT) {
    return json(res, 413, { error: `text exceeds ${MAX_INPUT} char limit` });
  }

  const masked = maskPII(text);
  const pii_masked = masked !== text;

  // Stage 1+2: LLM adversarial pipeline with multi-key failover; deterministic fallback otherwise.
  let items = null;
  let mode = 'deterministic-fallback';
  let llm_error = null;
  const cfgs = llmConfigs();
  if (cfgs.length && body.use_llm !== false) {
    for (const cfg of cfgs) {
      try {
        items = await llmAudit(masked, cfg);
        mode = 'llm-adversarial';
        llm_error = null;
        break;
      } catch (err) {
        llm_error = String(err.message || err).slice(0, 300);
        items = null;
      }
    }
  }
  if (!items) {
    const det = deterministicAudit(masked);
    items = det.items;
  }

  // Round 2: curated ambiguity pattern library — deterministic backstop
  // for the Two-Builder Test, merged in before the Span-Lock Gate.
  const patternFindings = scanPatterns(masked);
  items = [...items, ...patternFindings];

  // Stage 3: Span-Lock Gate — deterministic, cannot be bypassed.
  const rawLocked = spanLockGate(masked, items);

  // Deduplicate findings by (status, pillar, quote) including substring overlap (e.g. "ASAP" vs "done ASAP").
  const score = (x) => (x.option_a && x.option_b ? 2 : 0) + (x.note ? 1 : 0);
  const deduped = [];
  for (const it of rawLocked) {
    const q = String(it.source_quote || '').trim().toLowerCase();
    const idx = deduped.findIndex((prev) => {
      if (prev.status !== it.status || prev.pillar !== it.pillar) return false;
      const pq = String(prev.source_quote || '').trim().toLowerCase();
      if (!q && !pq) return true;
      return q && pq && (q === pq || q.includes(pq) || pq.includes(q));
    });
    if (idx === -1) {
      deduped.push(it);
    } else if (score(it) > score(deduped[idx]) || (score(it) === score(deduped[idx]) && q.length < String(deduped[idx].source_quote || '').trim().length)) {
      deduped[idx] = it;
    }
  }

  // Resolve cross-status conflicts on identical spans: if a phrase is flagged Unclear, do not also list it Confirmed.
  const unclearQuotes = new Set(
    deduped
      .filter((it) => it.status === 'Unclear' && it.source_quote)
      .map((it) => String(it.source_quote).trim().toLowerCase())
  );
  const resolved = deduped.filter((it) => {
    if (it.status !== 'Confirmed') return true;
    const q = String(it.source_quote || '').trim().toLowerCase();
    return !q || !unclearQuotes.has(q);
  });

  // A pillar is Missing iff it has NEITHER Confirmed NOR Unclear findings.
  const coveredPillars = new Set(
    resolved
      .filter((it) => it.status === 'Confirmed' || it.status === 'Unclear')
      .map((it) => it.pillar)
  );
  const missingPillars = PILLARS.filter((p) => !coveredPillars.has(p));

  const locked = resolved.filter(
    (it) => it.status !== 'Missing' || !coveredPillars.has(it.pillar)
  );
  // Ensure every unstated pillar is represented in the Missing column (in both LLM and deterministic modes).
  const existingMissing = new Set(locked.filter((it) => it.status === 'Missing').map((it) => it.pillar));
  for (const p of missingPillars) {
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
  for (const p of missingPillars) {
    questions.push({
      rank: p === 'Deliverable Artifact' || p === 'Timeline & Constraints' ? 'Blocker' : 'Scope-Shaper',
      pillar: p,
      question: ASK[p] || `Please confirm the ${p.toLowerCase()}.`,
    });
  }
  const seen = new Set();
  for (const it of locked) {
    if (it.status === 'Unclear' && it.source_quote && !seen.has(it.source_quote)) {
      seen.add(it.source_quote);
      questions.push({
        rank: 'Scope-Shaper',
        pillar: it.pillar,
        quote: it.source_quote,
        question: it.option_a && it.option_b
          ? `You said "${it.source_quote}". Do you mean ${it.option_a.replace(/^Option A:\s*/i, '').replace(/\.$/, '')}, or ${it.option_b.replace(/^Option B:\s*/i, '').replace(/\.$/, '')}?`
          : `What do you mean by "${it.source_quote}"? Could you give an example?`,
      });
    }
  }

  json(res, 200, {
    mode,
    llm_error,
    pii_masked,
    masked_text: masked,
    readiness,
    readiness_pct: Math.round((readiness / 5) * 100),
    pillars: pillarCounts,
    missing_pillars: missingPillars,
    items: locked,
    questions,
    input_chars: text.length,
    pattern_classes: AMBIGUITY_CLASSES.length,
    pattern_hits: patternFindings.length,
  });
}

/** Round 3: multi-thread ingestion — merge a message thread, audit the merge,
 *  and report cross-message contradictions (e.g. two different deadlines). */
async function handleAuditThread(req, res) {
  const body = await readBody(req);
  let payload;
  try { payload = JSON.parse(body || '{}'); } catch {
    return json(res, 400, { error: 'invalid JSON body' });
  }
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  if (messages.length === 0) return json(res, 400, { error: 'messages[] required' });
  const { merged, message_count, spans } = mergeThread(messages);
  const masked = maskPII(merged);
  const det = deterministicAudit(masked);
  const patternFindings = scanPatterns(masked);
  const locked = spanLockGate(masked, [...det.items, ...patternFindings]);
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
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return json(res, 400, { error: 'invalid JSON body' });
  }
  const followup_text = String(body.followup_text ?? '');
  if (!followup_text.trim()) return json(res, 400, { error: 'followup_text is required' });
  if (followup_text.length > MAX_INPUT) {
    return json(res, 413, { error: `followup_text exceeds ${MAX_INPUT} char limit` });
  }
  const result = await evaluateScopeGuard({
    locked_clauses: Array.isArray(body.locked_clauses) ? body.locked_clauses : [],
    followup_text,
    rate_per_hour: Number(body.rate_per_hour || 0),
    estimated_hours: Number(body.estimated_hours || 0),
    use_llm: body.use_llm === true,
    llm_configs: llmConfigs(),
  });
  return json(res, 200, result);
}

async function handleAuthSignup(req, res) {
  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
  const out = signupUser(body || {});
  return json(res, out.status, out.ok ? { token: out.token, user: out.user } : { error: out.error });
}

async function handleAuthLogin(req, res) {
  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
  const out = loginUser(body || {});
  return json(res, out.status, out.ok ? { token: out.token, user: out.user } : { error: out.error });
}

async function handleAuthGoogle(req, res) {
  let body = {};
  try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return json(res, 400, { error: 'invalid JSON body' }); }
  const out = googleLoginUser(body || {});
  return json(res, out.status, { token: out.token, user: out.user });
}

function handleAuthMe(req, res) {
  const hdr = String(req.headers.authorization || '');
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7).trim() : '';
  const claims = verifyToken(token);
  if (!claims) return json(res, 401, { error: 'Unauthorized' });
  return json(res, 200, { user: { id: claims.sub, name: claims.name, email: claims.email, role: claims.role } });
}

async function serveStatic(req, res, urlPath) {
  let filePath = urlPath === '/' ? '/index.html' : urlPath;
  filePath = normalize(join(PUBLIC, filePath));
  if (!filePath.startsWith(PUBLIC)) {
    res.writeHead(403); return res.end('forbidden');
  }
  try {
    const data = await readFile(filePath);
    const mime = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
        if (start <= end && start < data.length) {
          const chunk = data.subarray(start, end + 1);
          res.writeHead(206, {
            'Content-Type': mime,
            'Content-Range': `bytes ${start}-${end}/${data.length}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunk.length,
          });
          return res.end(chunk);
        }
      }
    }
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': data.length,
      'Accept-Ranges': 'bytes',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'POST' && url.pathname === '/api/audit') return await handleAudit(req, res);
    if (req.method === 'GET' && url.pathname === '/api/benchmark') {
      return json(res, 200, { ...runBenchmark(), codemix: runCodeMixBenchmark() });
    }
    if (req.method === 'GET' && url.pathname === '/api/competitors') {
      return json(res, 200, { competitors: competitorTable() });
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
    if (req.method === 'GET' && url.pathname === '/api/auth/me') return handleAuthMe(req, res);
    if (req.method === 'GET' && url.pathname === '/login') return await serveStatic(req, res, '/login.html');
    if (req.method === 'GET' && url.pathname === '/signup') return await serveStatic(req, res, '/signup.html');
    if (req.method === 'GET' && url.pathname === '/api/terms') {
      return json(res, 200, TERMS_DATA);
    }
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return json(res, 200, { ok: true, llm_configured: !!llmConfig(), pillars: PILLARS });
    }
    if (req.method === 'GET') return await serveStatic(req, res, url.pathname);
    res.writeHead(405); res.end('method not allowed');
  } catch (err) {
    json(res, 500, { error: String(err.message || err) });
  }
});

server.listen(PORT, () => {
  console.log(`BriefReady listening on http://localhost:${PORT} (LLM ${llmConfig() ? 'configured' : 'not configured — deterministic fallback mode'})`);
});