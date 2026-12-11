// Direct Groq API call — minimal, prints HTTP status + model + response.
import { readFileSync } from 'node:fs';

const key = readFileSync('E:\\VeriLoom_Round2\\.groq_keys', 'utf8')
  .split(/\r?\n/).map((s) => s.trim()).find((s) => s.startsWith('gsk_'));

const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
  body: JSON.stringify({
    model: 'qwen/qwen3.8-27b',
    messages: [{ role: 'user', content: 'Reply with exactly: {"ok":true}' }],
    temperature: 0,
    max_tokens: 50,
  }),
});
const body = await res.json();
console.log('HTTP', res.status);
console.log('MODEL', body.model);
console.log('CONTENT', body.choices?.[0]?.message?.content);
console.log('KEY_PREFIX', key.slice(0, 12) + '...');
