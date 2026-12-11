// BriefReady — live E2E probe against running server, LLM (Groq) mode.
// Verifies /api/health reports llm_configured=true and /api/audit returns
// llm-pipeline items with evidence-locked quotes.
const BASE = 'http://localhost:4700';

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail || ''}`);
}

// 1. Health
const health = await (await fetch(BASE + '/api/health')).json();
check('health.llm_configured', health.llm_configured === true, `llm_configured=${health.llm_configured}, provider=${health.provider || '?'}`);

// 2. Audit with LLM
const brief = `We need a mobile app for our restaurant. Launch by March 15, no exceptions. Budget is around 50k. The app should let customers order food and track delivery.`;
const audit = await post('/api/audit', { text: brief, use_llm: true });
check('audit.status', audit.status === 200, `HTTP ${audit.status}`);
check('audit.mode', audit.json?.mode === 'llm-adversarial', `mode=${audit.json?.mode}`);
check('audit.has_items', Array.isArray(audit.json?.items) && audit.json.items.length > 0, `items=${audit.json?.items?.length}`);
const llmItems = (audit.json?.items || []).filter((i) => i.detection === 'llm-pipeline');
check('audit.llm_items', llmItems.length > 0, `llm-pipeline items=${llmItems.length}`);
check('audit.quotes_locked', llmItems.every((i) => !i.source_quote || brief.includes(i.source_quote)), `quotes=${llmItems.map((i) => i.source_quote?.slice(0, 25)).join(' | ')}`);
check('audit.readiness', typeof audit.json?.readiness_pct === 'number', `readiness=${audit.json?.readiness_pct}%`);

// 3. Deterministic fallback still works (use_llm=false)
const det = await post('/api/audit', { text: brief, use_llm: false });
check('audit.deterministic', det.json?.mode === 'deterministic-fallback', `mode=${det.json?.mode}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.error('FAILED:', failed.map((f) => f.name).join(', ')); process.exit(1); }
console.log('LIVE GROQ E2E: PASS');
