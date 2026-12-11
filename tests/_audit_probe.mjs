// Pre-results audit: does BriefReady actually help a real user?
const BASE = 'http://127.0.0.1:4700';

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}
async function get(path) {
  const res = await fetch(BASE + path);
  return { status: res.status, data: await res.json() };
}

// ---- Scenario 1: messy real-world brief (like a client WhatsApp dump) ----
const messyBrief = `Hi, we need a website for our tiffin service. Budget is around 50k.
Please make it modern and user friendly. We want online ordering and also a WhatsApp
catalogue with 50 messages automated. Timeline is 2 weeks, actually maybe 1 month
since my partner is travelling. Contact me at ramesh@gmail.com or 9876543210.
Also need an admin panel maybe. Design should be premium like Swiggy.`;

const a = await post('/api/audit', { text: messyBrief });
console.log('=== /api/audit (messy brief) status', a.status, '===');
console.log(JSON.stringify({
  mode: a.data.mode,
  readiness: a.data.readiness,
  readiness_pct: a.data.readiness_pct,
  missing_pillars: a.data.missing_pillars,
  pattern_hits: a.data.pattern_hits,
  pii_masked: a.data.pii_masked,
  items_count: (a.data.items || []).length,
  questions: (a.data.questions || []).slice(0, 4),
}, null, 2));

// ---- Scenario 2: contradictory thread (the judge question) ----
const thread = [
  { sender: 'client', text: 'Budget is 50k for the whole app, final.' },
  { sender: 'client', text: 'Ok my partner says budget is 50,000 total, no more.' },
  { sender: 'client', text: 'Deadline: done in 2 weeks please.' },
  { sender: 'client', text: 'Actually take 1 month, no rush.' },
  { sender: 'client', text: 'Landing page only, 1 page.' },
  { sender: 'client', text: 'Also make it 5 pages with blog.' },
];
const t = await post('/api/audit-thread', { messages: thread });
console.log('=== /api/audit-thread (contradictory thread) status', t.status, '===');
console.log(JSON.stringify({
  message_count: t.data.message_count,
  contradictions: t.data.contradictions,
  readiness_pct: t.data.readiness_pct,
}, null, 2));

// ---- Scenario 3: benchmark + competitors + health ----
const b = await get('/api/benchmark');
console.log('=== /api/benchmark status', b.status, '===');
console.log(JSON.stringify(b.data).slice(0, 600));

const c = await get('/api/competitors');
console.log('=== /api/competitors status', c.status, '===');
console.log(JSON.stringify(c.data).slice(0, 600));

const h = await get('/api/health');
console.log('=== /api/health ===', JSON.stringify(h.data));
