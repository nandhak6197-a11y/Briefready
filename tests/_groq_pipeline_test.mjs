// BriefReady — full LLM pipeline test against Groq (Extractor -> Skeptic).
import { readFileSync } from 'node:fs';
import { llmAudit } from '../lib/llm.js';

const keys = readFileSync('E:\\VeriLoom_Round2\\.groq_keys', 'utf8')
  .split(/\r?\n/).map((s) => s.trim()).filter((s) => s.startsWith('gsk_'));
const cfg = {
  apiKey: keys[0],
  provider: 'groq',
  baseUrl: 'https://api.groq.com/openai/v1',
  model: 'qwen/qwen3.8-27b',
  timeoutMs: 45000,
};

const brief = `We need a mobile app for our restaurant. Launch by March 15, no exceptions. Budget is around 50k. The app should let customers order food and track delivery.`;

try {
  const items = await llmAudit(brief, cfg);
  console.log('LLM PIPELINE OK — items:', items.length);
  for (const it of items) {
    console.log(`- [${it.status}] ${it.pillar} :: ${it.label || it.note} :: quote="${(it.source_quote || '').slice(0, 60)}"`);
  }
  if (!items.length) { console.error('EMPTY ITEMS'); process.exit(1); }
  console.log('GROQ LLM PIPELINE TEST: PASS');
} catch (e) {
  console.error('GROQ LLM PIPELINE TEST: FAIL');
  console.error(e.message);
  process.exit(1);
}
