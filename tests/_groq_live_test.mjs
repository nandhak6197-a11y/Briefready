// BriefReady — live Groq API connectivity test.
// Verifies the key from VeriLoom's .groq_keys works against api.groq.com
// using the same OpenAI-compatible protocol BriefReady's lib/llm.js uses.
import { readFileSync } from 'node:fs';

const KEY_FILE = 'E:\\VeriLoom_Round2\\.groq_keys';
const BASE = 'https://api.groq.com/openai/v1';
const MODEL = process.env.GROQ_TEST_MODEL || 'qwen/qwen3.8-27b';

const keys = readFileSync(KEY_FILE, 'utf8')
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter((s) => s.startsWith('gsk_'));

console.log(`Loaded ${keys.length} Groq keys from ${KEY_FILE}`);
const apiKey = keys[0];
console.log(`Using key: ${apiKey.slice(0, 12)}...${apiKey.slice(-6)}`);

const body = {
  model: MODEL,
  messages: [
    { role: 'system', content: 'You are a JSON-only assistant. Return STRICT JSON only.' },
    { role: 'user', content: 'Return JSON: {"ok": true, "provider": "groq", "model": "' + MODEL + '"}' },
  ],
  temperature: 0,
  response_format: { type: 'json_object' },
};

const t0 = Date.now();
const res = await fetch(`${BASE}/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
  body: JSON.stringify(body),
});
const latency = Date.now() - t0;

console.log(`HTTP ${res.status} in ${latency}ms`);
const data = await res.json();
if (!res.ok) {
  console.error('GROQ ERROR:', JSON.stringify(data).slice(0, 500));
  process.exit(1);
}
const content = data?.choices?.[0]?.message?.content;
console.log('MODEL:', data?.model);
console.log('CONTENT:', content);
try {
  const parsed = JSON.parse(content);
  console.log('PARSED OK:', JSON.stringify(parsed));
  console.log('LIVE GROQ TEST: PASS');
} catch (e) {
  console.error('JSON parse failed:', e.message);
  process.exit(1);
}
