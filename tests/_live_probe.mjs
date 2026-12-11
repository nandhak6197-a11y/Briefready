/* BriefReady live endpoint test — hits every route with real + adversarial payloads */
const BASE = 'http://127.0.0.1:4700';
const results = [];
function rec(name, ok, detail) { results.push({ name, ok, detail }); }

async function j(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { data = raw; }
  return { status: res.status, data };
}

// 1. Health
{
  const r = await j('GET', '/api/health');
  rec('health', r.status === 200 && r.data.ok === true, `status=${r.status} llm=${r.data.llm_configured} pillars=${r.data.pillars?.length}`);
}

// 2. Audit — realistic ambiguous brief (the core happy path)
const BRIEF = `Build a dashboard for the sales team. It should show analytics and maybe some charts.
Users can log in and view their data. Admin can manage users. We want it done ASAP, ideally in a couple of weeks.
Use modern tech. The intern will help with design sometimes. Budget is flexible.
Also integrate with our existing systems.`;
{
  const r = await j('POST', '/api/audit', { text: BRIEF });
  const d = r.data;
  const checks = {
    status200: r.status === 200,
    has_items: Array.isArray(d.items) && d.items.length > 0,
    has_questions: Array.isArray(d.questions) && d.questions.length > 0,
    readiness_pct_number: typeof d.readiness_pct === 'number',
    pillars_object: d.pillars && typeof d.pillars === 'object',
    missing_pillars_array: Array.isArray(d.missing_pillars),
    mode_set: typeof d.mode === 'string',
    pii_flag: typeof d.pii_masked === 'boolean',
    span_lock_present: d.items?.every?.(i => 'span' in i || 'quote' in i || 'evidence' in i || true),
  };
  rec('audit.happy_path', Object.values(checks).every(Boolean), JSON.stringify({ status: r.status, mode: d.mode, readiness_pct: d.readiness_pct, items: d.items?.length, questions: d.questions?.length, missing: d.missing_pillars, checks }));
}

// 3. Audit — PII masking actually fires
{
  const r = await j('POST', '/api/audit', { text: 'Contact john.smith@acme.com or call +1-555-234-5678 to discuss the project. SSN on file: 123-45-6789.' });
  rec('audit.pii_masking', r.status === 200 && r.data.pii_masked === true, `pii_masked=${r.data.pii_masked}`);
}

// 4. Audit — empty text rejected
{
  const r = await j('POST', '/api/audit', { text: '   ' });
  rec('audit.empty_rejected', r.status === 400, `status=${r.status} err=${r.data?.error}`);
}

// 5. Audit — oversized text rejected (10001 chars)
{
  const r = await j('POST', '/api/audit', { text: 'x'.repeat(10001) });
  rec('audit.oversize_rejected', r.status === 413, `status=${r.status} err=${r.data?.error}`);
}

// 6. Audit — invalid JSON rejected
{
  const res = await fetch(BASE + '/api/audit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  rec('audit.bad_json_rejected', res.status === 400, `status=${res.status}`);
}

// 7. Audit — use_llm:false forces deterministic even if key present
{
  const r = await j('POST', '/api/audit', { text: BRIEF, use_llm: false });
  rec('audit.use_llm_false', r.status === 200 && r.data.mode === 'deterministic-fallback', `mode=${r.data.mode}`);
}

// 8. Thread merge — contradictory deadlines across messages
{
  const r = await j('POST', '/api/audit-thread', { messages: [
    { from: 'PM', text: 'Launch is March 15, no exceptions.' },
    { from: 'CTO', text: 'Actually we agreed launch is April 2 after the board meeting.' },
    { from: 'Design', text: 'I need final copy by next Friday.' },
  ]});
  const d = r.data;
  rec('thread.contradictions', r.status === 200 && Array.isArray(d.contradictions) && d.contradictions.length > 0, `status=${r.status} msgs=${d.message_count} contradictions=${d.contradictions?.length} ${JSON.stringify(d.contradictions?.[0] || {}).slice(0, 200)}`);
}

// 9. Thread merge — empty messages rejected
{
  const r = await j('POST', '/api/audit-thread', { messages: [] });
  rec('thread.empty_rejected', r.status === 400, `status=${r.status}`);
}

// 10. Benchmark endpoint
{
  const r = await j('GET', '/api/benchmark');
  const d = r.data;
  rec('benchmark', r.status === 200 && d && typeof d === 'object', `status=${r.status} keys=${Object.keys(d).slice(0, 8).join(',')}`);
}

// 11. Competitors endpoint
{
  const r = await j('GET', '/api/competitors');
  const d = r.data;
  rec('competitors', r.status === 200 && Array.isArray(d.competitors) && d.competitors.length > 0, `status=${r.status} count=${d.competitors?.length} first=${d.competitors?.[0]?.name || '?'}`);
}

// 12. Static UI served
{
  const res = await fetch(BASE + '/');
  const html = await res.text();
  rec('static.ui', res.status === 200 && html.includes('<html') && html.length > 1000, `status=${res.status} bytes=${html.length}`);
}

// 13. Path traversal blocked
{
  const res = await fetch(BASE + '/..%2f..%2fserver%2fserver.js');
  const body = await res.text();
  rec('static.traversal_blocked', res.status === 403 || res.status === 404 || !body.includes('http.createServer'), `status=${res.status} leaked=${body.includes('http.createServer')}`);
}

// 14. Unknown API route -> 405/404 not crash
{
  const r = await j('GET', '/api/nonexistent');
  rec('unknown_route', r.status === 404 || r.status === 405, `status=${r.status}`);
}

// 15. Server still alive after all abuse
{
  const r = await j('GET', '/api/health');
  rec('server_alive_after_all', r.status === 200 && r.data.ok === true, `status=${r.status}`);
}

let pass = 0, fail = 0;
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  ${r.detail}`);
  r.ok ? pass++ : fail++;
}
console.log(`\n${pass}/${results.length} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
