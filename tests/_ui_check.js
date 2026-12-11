
/* ============ HELPERS ============ */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ============ NIGHT SKY CANVAS (stars + constellation links) ============ */
(function () {
  const canvas = $('bgCanvas');
  const ctx = canvas.getContext('2d');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W, H, stars = [];
  const mouse = { x: -9999, y: -9999 };

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
    const n = Math.min(140, Math.floor(W / 10));
    stars = Array.from({ length: n }, () => ({
      x: Math.random() * W,
      y: Math.random() * H,
      r: Math.random() * 1.4 + 0.3,
      tw: Math.random() * Math.PI * 2,          // twinkle phase
      twSpeed: 0.008 + Math.random() * 0.02,   // twinkle speed
      vx: (Math.random() - 0.5) * 0.08,
      vy: (Math.random() - 0.5) * 0.08,
    }));
  }
  resize();
  window.addEventListener('resize', resize, { passive: true });
  window.addEventListener('mousemove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });

  function frame() {
    ctx.clearRect(0, 0, W, H);
    for (const s of stars) {
      s.tw += s.twSpeed;
      const alpha = 0.35 + 0.65 * Math.abs(Math.sin(s.tw));
      // mouse glow proximity
      const dx = s.x - mouse.x, dy = s.y - mouse.y;
      const d2 = dx * dx + dy * dy;
      const near = d2 < 140 * 140;
      ctx.beginPath();
      ctx.arc(s.x, s.y, near ? s.r * 1.8 : s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255,255,255,${near ? Math.min(1, alpha + 0.3) : alpha})`;
      ctx.fill();
      if (!reduced) {
        s.x += s.vx; s.y += s.vy;
        if (s.x < 0) s.x = W; if (s.x > W) s.x = 0;
        if (s.y < 0) s.y = H; if (s.y > H) s.y = 0;
      }
    }
    // faint constellation links between close stars
    const LINK = 90;
    for (let i = 0; i < stars.length; i++) {
      for (let j = i + 1; j < stars.length; j++) {
        const a = stars[i], b = stars[j];
        const dx = a.x - b.x, dy = a.y - b.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < LINK * LINK) {
          const alpha = (1 - Math.sqrt(d2) / LINK) * 0.14;
          ctx.strokeStyle = `rgba(255,255,255,${alpha})`;
          ctx.lineWidth = 0.6;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    requestAnimationFrame(frame);
  }
  frame();
})();

/* ============ BANNER DISMISS ============ */
$('bannerClose').addEventListener('click', () => $('topBanner').classList.add('hidden'));

/* ============ HEADER SCROLLED STATE + SCROLL SPY ============ */
const header = $('siteHeader');
window.addEventListener('scroll', () => {
  header.classList.toggle('scrolled', window.scrollY > 24);
}, { passive: true });

const navLinks = document.querySelectorAll('.nav a[data-nav]');
const spy = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) {
      navLinks.forEach((a) => a.classList.toggle('active', a.dataset.nav === e.target.id));
    }
  }
}, { rootMargin: '-40% 0px -55% 0px' });
['top', 'how', 'workspace', 'about'].forEach((id) => { const el = $(id); if (el) spy.observe(el); });

/* ============ MOBILE NAV ============ */
$('navToggle').addEventListener('click', () => {
  const nav = $('mainNav');
  const open = nav.classList.toggle('open');
  $('navToggle').setAttribute('aria-expanded', String(open));
});
navLinks.forEach((a) => a.addEventListener('click', () => $('mainNav').classList.remove('open')));

/* ============ SCROLL REVEAL (steps + findings + questions) ============ */
const revealObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (e.isIntersecting) {
      const el = e.target;
      const delay = Number(el.dataset.revealDelay || 0);
      setTimeout(() => el.classList.add('revealed'), delay);
      revealObserver.unobserve(el);
    }
  }
}, { threshold: 0.12 });
document.querySelectorAll('.step').forEach((el, i) => {
  el.dataset.revealDelay = i * 120;
  revealObserver.observe(el);
});

/* ============ BADGES ============ */
function badge(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'confirmed') return '<span class="badge b-confirmed">Confirmed</span>';
  if (s === 'unclear') return '<span class="badge b-unclear">Unclear</span>';
  return '<span class="badge b-missing">Missing</span>';
}

/* ============ RENDER ============ */
function render(data) {
  $('summary').innerHTML = `
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px;">
      <div class="meter" style="flex:1;"><div id="meterFill"></div></div>
      <span class="meta">${data.readiness_pct}%</span>
    </div>
    <div>${Object.entries(data.pillars).map(([p, n]) => `<span class="pill ${n > 0 ? 'on' : ''}">${esc(p)}: ${n}</span>`).join('')}</div>
    ${data.llm_error ? `<p class="err">LLM error (fell back to deterministic): ${esc(data.llm_error)}</p>` : ''}
    ${data.pii_masked ? '<p class="meta">PII was masked before analysis.</p>' : ''}`;

  // animate meter after paint
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const fill = $('meterFill');
    if (fill) fill.style.width = data.readiness_pct + '%';
  }));

  $('results').innerHTML = data.items.map((it) => `
    <div class="item">
      ${badge(it.status)} <strong>${esc(it.pillar)}</strong>
      ${it.span_locked === false ? '<span class="badge b-missing">span-lock failed → downgraded</span>' : ''}
      ${it.source_quote ? `<div class="quote">${esc(it.source_quote)}</div>` : '<div class="meta">[To be confirmed]</div>'}
      ${it.option_a || it.option_b ? `<div class="opts">${esc(it.option_a || '')} ${esc(it.option_b || '')}</div>` : ''}
      ${it.note ? `<div class="note">${esc(it.note)}</div>` : ''}
    </div>`).join('') || '<p class="meta">No findings.</p>';

  $('questions').innerHTML = data.questions.length
    ? '<ol class="questions">' + data.questions.map((q) => `<li><span class="badge ${q.rank === 'Blocker' ? 'b-blocker' : 'b-shaper'}">${esc(q.rank)}</span> <strong>${esc(q.pillar)}</strong> — ${esc(q.question)}</li>`).join('') + '</ol>'
    : 'No questions generated.';

  // staggered reveal of findings + questions
  document.querySelectorAll('#results .item').forEach((el, i) => {
    el.dataset.revealDelay = Math.min(i * 70, 700);
    revealObserver.observe(el);
  });
  document.querySelectorAll('#questions li').forEach((el, i) => {
    el.dataset.revealDelay = Math.min(i * 90, 900);
    revealObserver.observe(el);
  });
}

/* ============ SCROLL PROGRESS + BACK TO TOP ============ */
const progressEl = $('scrollProgress');
const backTop = $('backTop');
window.addEventListener('scroll', () => {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const pct = max > 0 ? (window.scrollY / max) * 100 : 0;
  progressEl.style.width = pct + '%';
  backTop.classList.toggle('show', window.scrollY > 500);
}, { passive: true });
backTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));

/* ============ TOAST ============ */
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}

/* ============ ACTIVITY LOG ============ */
const logEl = $('activityLog');
function logLine(msg, ok = false) {
  const now = new Date();
  const ts = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0') + ':' + String(now.getSeconds()).padStart(2, '0');
  const line = document.createElement('div');
  line.className = 'log-line' + (ok ? ' ok' : '');
  line.innerHTML = `<span class="t">${ts}</span>${esc(msg)}`;
  logEl.appendChild(line);
  while (logEl.children.length > 60) logEl.removeChild(logEl.firstChild);
  requestAnimationFrame(() => line.classList.add('shown'));
  logEl.scrollTop = logEl.scrollHeight;
}

/* ============ PIPELINE STAGE ANIMATION ============ */
const stageEls = [...document.querySelectorAll('.pipe-stage')];
const arrowEls = [...document.querySelectorAll('.pipe-arrow')];
function resetPipeline() {
  stageEls.forEach((el) => el.classList.remove('active', 'done'));
  arrowEls.forEach((el) => el.classList.remove('lit'));
}
function lightStage(i) {
  stageEls.forEach((el, idx) => {
    el.classList.toggle('active', idx === i);
    el.classList.toggle('done', idx < i);
  });
  arrowEls.forEach((el, idx) => el.classList.toggle('lit', idx < i));
}
function completePipeline() {
  stageEls.forEach((el) => { el.classList.remove('active'); el.classList.add('done'); });
  arrowEls.forEach((el) => el.classList.add('lit'));
}

/* ============ PILLAR MATRIX LIVE COUNTERS ============ */
function updatePillarMatrix(pillars) {
  document.querySelectorAll('.pillar-card').forEach((card) => {
    const name = card.dataset.pillar.replace(/&amp;/g, '&');
    const key = Object.keys(pillars || {}).find((p) => p.toLowerCase() === name.toLowerCase());
    const n = key ? pillars[key] : 0;
    card.querySelector('.pillar-count').textContent = n;
    card.classList.toggle('hit', n > 0);
  });
}

/* ============ SAMPLE BRIEF ============ */
const SAMPLE_BRIEF = `Hi, I need a modern website for my bakery. Something clean and professional with an online order form. I want it done ASAP. My email is john@example.com and phone +91 98765 43210. Budget is flexible. I'll send you photos of the shop. The site should look good on mobile too.`;
function loadSample() {
  $('input').value = SAMPLE_BRIEF;
  logLine('Sample brief loaded (bakery scenario from the PDF).');
  toast('Sample brief loaded');
}
$('sample').addEventListener('click', loadSample);
$('clear').addEventListener('click', () => {
  $('input').value = '';
  $('results').innerHTML = '';
  $('summary').innerHTML = '';
  $('questions').innerHTML = '<p class="meta">Run an audit to generate questions.</p>';
  $('exportBar').style.display = 'none';
  $('status').textContent = '';
  resetPipeline();
  logLine('Workspace cleared.');
});

/* ============ KEYBOARD SHORTCUTS ============ */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { $('clear').click(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); $('run').click(); }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'l' || e.key === 'L')) { e.preventDefault(); loadSample(); }
});

/* ============ EXPORT HELPERS ============ */
let lastAudit = null;
function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
$('exportMd').addEventListener('click', () => {
  if (!lastAudit) return;
  const md = ['# BriefReady — Client Questions', '',
    `Readiness: ${lastAudit.readiness_pct}% · ${lastAudit.input_chars} chars analysed`, '',
    ...lastAudit.questions.map((q, i) => `${i + 1}. **[${q.rank}] ${q.pillar}** — ${q.question}`)].join('\n');
  download('briefready-questions.md', md, 'text/markdown');
  logLine('Exported questions as Markdown.', true);
  toast('Questions exported (.md)');
});
$('exportJson').addEventListener('click', () => {
  if (!lastAudit) return;
  download('briefready-findings.json', JSON.stringify(lastAudit, null, 2), 'application/json');
  logLine('Exported findings as JSON.', true);
  toast('Findings exported (.json)');
});
$('copyQuestions').addEventListener('click', async () => {
  if (!lastAudit) return;
  const text = lastAudit.questions.map((q, i) => `${i + 1}. [${q.rank}] ${q.pillar}: ${q.question}`).join('\n');
  try { await navigator.clipboard.writeText(text); toast('Questions copied to clipboard'); logLine('Questions copied to clipboard.', true); }
  catch { toast('Clipboard blocked — use Export instead'); }
});

/* ============ RENDER ============ */
$('run').addEventListener('click', async () => {
  const text = $('input').value;
  const status = $('status');
  if (!text.trim()) {
    status.className = 'status-line error';
    status.textContent = 'Paste a brief first.';
    return;
  }
  $('run').disabled = true;
  status.className = 'status-line working';
  status.innerHTML = '<span class="spinner"></span>Auditing — extracting claims, running Two-Builder Test, span-locking evidence…';

  try {
    const t0 = performance.now();
    resetPipeline();
    logLine('Audit started — deterministic pipeline.');
    lightStage(0);
    const res = await fetch('/api/audit', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, use_llm: $('useLlm').checked }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    lastAudit = data;

    // small deliberate delay so the transition reads as intentional, not janky
    await new Promise((r) => setTimeout(r, 250));
    lightStage(3);
    render(data);
    completePipeline();
    updatePillarMatrix(data.pillars || {});
    $('exportBar').style.display = 'flex';
    const ms = Math.round(performance.now() - t0);
    status.className = 'status-line done';
    status.textContent = `✓ Done — ${data.input_chars} chars analysed, ${data.items.length} findings, ${data.questions.length} questions in ${ms}ms.`;
    logLine(`Audit complete in ${ms}ms — readiness ${data.readiness_pct ?? '?'}%.`, true);
  } catch (e) {
    status.className = 'status-line error';
    status.innerHTML = `<span class="err">✗ ${esc(e.message)}</span>`;
    resetPipeline();
    logLine(`Audit failed: ${e.message}`);
  } finally {
    $('run').disabled = false;
  }
});

