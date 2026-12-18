const AUTH_TOKEN_KEY = 'briefready_auth_token_v1';
const AUTH_USER_KEY = 'briefready_auth_user_v1';

function navigateSmooth(url) {
  document.body.classList.add('is-leaving');
  setTimeout(() => { location.href = url; }, 290);
}

function saveSessionAndGo(data) {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, data.token);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
    sessionStorage.setItem('briefready_just_authed', JSON.stringify({
      name: data.user?.name || 'there',
      ts: Date.now(),
    }));
  } catch {}
  navigateSmooth('/');
}

document.addEventListener('DOMContentLoaded', () => {
  const themeBtn = document.getElementById('authThemeToggle');
  function syncAuthTheme() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (themeBtn) {
      themeBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      themeBtn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
    }
  }
  syncAuthTheme();
  themeBtn?.addEventListener('click', () => {
    const html = document.documentElement;
    const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    html.classList.add('theme-transition');
    html.setAttribute('data-theme', next);
    try { localStorage.setItem('briefready-theme', next); } catch {}
    syncAuthTheme();
    setTimeout(() => html.classList.remove('theme-transition'), 220);
  });

  // Dimensional 2D -> 3D -> 4D extruded grid canvas behind login & signup cards
  (function initAuthDimCanvas() {
    const cv = document.getElementById('authDimCanvas');
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    let W = 0, H = 0, dpr = 1;

    function resize() {
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const CELL = 36;
    function field(ix, iy, t, dim3, dim4) {
      const w1 = Math.sin(ix * 0.34 + t * 0.65) * Math.cos(iy * 0.31 - t * 0.52);
      const w2 = Math.sin((ix + iy) * 0.22 - t * 0.8 + Math.cos(ix * 0.17) * 1.4);
      const w3 = Math.cos(ix * 0.52 - iy * 0.48 + t * 0.45);
      const wave = w1 * 0.45 + w2 * 0.35 + w3 * 0.20;
      const z = wave * 24 * dim3;
      const w = Math.sin(ix * 0.27 - t * 0.9 + w1 * 2.0) * dim4;
      return { wave, z, w };
    }

    const start = performance.now();
    function draw(now) {
      requestAnimationFrame(draw);
      if (!W || !H) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

      const t = (now - start) / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const cyc = (Math.sin(t * 0.36) + 1) * 0.5;
      const dim3 = Math.min(1, Math.max(0, cyc * 2.1));
      const dim4 = Math.min(1, Math.max(0, (cyc - 0.34) * 1.75));

      const cols = Math.ceil(W / CELL) + 3;
      const rows = Math.ceil(H / CELL) + 3;
      const shiftX = (t * 8) % CELL;
      const shiftY = (t * 4) % CELL;

      const pts = new Array(rows);
      for (let r = 0; r < rows; r++) {
        pts[r] = new Array(cols);
        const gy = (r - 1) * CELL + shiftY;
        for (let c = 0; c < cols; c++) {
          const gx = (c - 1) * CELL + shiftX;
          const ix = c - Math.floor((t * 8) / CELL);
          const iy = r - Math.floor((t * 4) / CELL);
          const f = field(ix, iy, t, dim3, dim4);
          const dx = f.z * 0.36 + f.w * 7;
          const dy = -f.z * 0.42 + f.w * 5;
          pts[r][c] = { px: gx + dx, py: gy + dy, f, ix, iy };
        }
      }

      // 1. Crisp base grid lines visible across dark wine, mid orange, and pale horizon
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(255, 240, 224, 0.13)';
      ctx.beginPath();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const p = pts[r][c];
          if (c === 0) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        }
      }
      for (let c = 0; c < cols; c++) {
        for (let r = 0; r < rows; r++) {
          const p = pts[r][c];
          if (r === 0) ctx.moveTo(p.px, p.py);
          else ctx.lineTo(p.px, p.py);
        }
      }
      ctx.stroke();

      // 2. 2D tiles -> 3D extruded cubes -> 4D inner hyper-cells (clearer warm gold/cream/wine strokes)
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          const p00 = pts[r][c];
          const p10 = pts[r][c + 1];
          const p11 = pts[r + 1][c + 1];
          const p01 = pts[r + 1][c];
          const act = Math.max(0, (p00.f.wave - 0.1) / 0.9);
          if (act <= 0.02) continue;

          const isWarm = ((p00.ix * 7 + p00.iy * 13) & 3) === 0;
          const rgb = isWarm ? '249, 243, 230' : ((p00.ix + p00.iy) & 1) ? '237, 210, 140' : '220, 118, 72';

          ctx.fillStyle = `rgba(${rgb}, ${(0.095 * act).toFixed(3)})`;
          ctx.beginPath();
          ctx.moveTo(p00.px, p00.py);
          ctx.lineTo(p10.px, p10.py);
          ctx.lineTo(p11.px, p11.py);
          ctx.lineTo(p01.px, p01.py);
          ctx.closePath();
          ctx.fill();

          if (dim3 > 0.08 && act > 0.16) {
            const lift = (11 + 19 * act) * dim3;
            const lx = -lift * 0.45, ly = -lift * 0.65;
            const q00 = [p00.px + lx, p00.py + ly];
            const q10 = [p10.px + lx, p10.py + ly];
            const q11 = [p11.px + lx, p11.py + ly];
            const q01 = [p01.px + lx, p01.py + ly];

            ctx.strokeStyle = `rgba(${rgb}, ${(0.29 * act * dim3).toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(q00[0], q00[1]); ctx.lineTo(q10[0], q10[1]);
            ctx.lineTo(q11[0], q11[1]); ctx.lineTo(q01[0], q01[1]); ctx.closePath();
            ctx.moveTo(p00.px, p00.py); ctx.lineTo(q00[0], q00[1]);
            ctx.moveTo(p10.px, p10.py); ctx.lineTo(q10[0], q10[1]);
            ctx.moveTo(p11.px, p11.py); ctx.lineTo(q11[0], q11[1]);
            ctx.moveTo(p01.px, p01.py); ctx.lineTo(q01[0], q01[1]);
            ctx.stroke();

            if (dim4 > 0.08 && act > 0.26) {
              const cx = (q00[0] + q11[0]) * 0.5;
              const cy = (q00[1] + q11[1]) * 0.5;
              const k = 0.42 + 0.14 * Math.sin(t * 1.4 + p00.ix * 0.4 + p00.iy * 0.5);
              const h00 = [cx + (q00[0] - cx) * k, cy + (q00[1] - cy) * k + 3];
              const h10 = [cx + (q10[0] - cx) * k, cy + (q10[1] - cy) * k + 3];
              const h11 = [cx + (q11[0] - cx) * k, cy + (q11[1] - cy) * k + 3];
              const h01 = [cx + (q01[0] - cx) * k, cy + (q01[1] - cy) * k + 3];

              ctx.strokeStyle = `rgba(${rgb}, ${(0.34 * act * dim4).toFixed(3)})`;
              ctx.beginPath();
              ctx.moveTo(h00[0], h00[1]); ctx.lineTo(h10[0], h10[1]);
              ctx.lineTo(h11[0], h11[1]); ctx.lineTo(h01[0], h01[1]); ctx.closePath();
              ctx.moveTo(q00[0], q00[1]); ctx.lineTo(h00[0], h00[1]);
              ctx.moveTo(q10[0], q10[1]); ctx.lineTo(h10[0], h10[1]);
              ctx.moveTo(q11[0], q11[1]); ctx.lineTo(h11[0], h11[1]);
              ctx.moveTo(q01[0], q01[1]); ctx.lineTo(h01[0], h01[1]);
              ctx.stroke();
            }
          }
        }
      }
    }
    requestAnimationFrame(draw);
  })();

  const mode = document.body.dataset.authMode || 'login';
  const form = document.getElementById('authForm');
  const errEl = document.getElementById('authErr');
  const passEl = document.getElementById('authPass');
  const eyeBtn = document.getElementById('authEye');

  eyeBtn?.addEventListener('click', () => {
    if (!passEl) return;
    passEl.type = passEl.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('forgotBtn')?.addEventListener('click', () => {
    if (errEl) {
      errEl.style.color = '#93c5fd';
      errEl.textContent = 'Demo account: demo@briefready.app / BriefReady@2026';
    }
  });

  document.getElementById('fillDemoBtn')?.addEventListener('click', () => {
    const emailEl = document.getElementById('authEmail');
    if (emailEl) emailEl.value = 'demo@briefready.app';
    if (passEl) passEl.value = 'BriefReady@2026';
    if (errEl) errEl.textContent = '';
  });

  document.querySelectorAll('a[href="/"], a[href="/login"], a[href="/signup"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      navigateSmooth(a.getAttribute('href'));
    });
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (errEl) { errEl.style.color = '#fca5a5'; errEl.textContent = ''; }
    const submitBtn = form.querySelector('button[type="submit"]');
    const origHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.classList.add('is-loading');
      submitBtn.innerHTML = `<span class="auth-btn-spin"></span><span>${mode === 'signup' ? 'Creating account…' : 'Signing in…'}</span>`;
    }
    const email = document.getElementById('authEmail')?.value || '';
    const password = passEl?.value || '';
    const name = document.getElementById('authName')?.value || '';
    const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, name }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (errEl) errEl.textContent = data.error || 'Authentication failed.';
        if (submitBtn) { submitBtn.disabled = false; submitBtn.classList.remove('is-loading'); submitBtn.innerHTML = origHtml; }
        return;
      }
      saveSessionAndGo(data);
    } catch {
      if (errEl) errEl.textContent = 'Network error. Please try again.';
      if (submitBtn) { submitBtn.disabled = false; submitBtn.classList.remove('is-loading'); submitBtn.innerHTML = origHtml; }
    }
  });

  document.getElementById('googleBtn')?.addEventListener('click', async () => {
    const gBtn = document.getElementById('googleBtn');
    const origHtml = gBtn ? gBtn.innerHTML : '';
    if (errEl) { errEl.style.color = '#fca5a5'; errEl.textContent = ''; }
    if (gBtn) {
      gBtn.disabled = true;
      gBtn.classList.add('is-loading');
      gBtn.innerHTML = '<span class="auth-btn-spin"></span><span>Connecting Google…</span>';
    }
    const typedEmail = (document.getElementById('authEmail')?.value || '').trim();
    const email = /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(typedEmail) ? typedEmail : 'demo@briefready.app';
    try {
      let res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.status === 404) {
        // Fallback to demo login if host is still warming/deploying
        res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'demo@briefready.app', password: 'BriefReady@2026' }),
        });
      }
      const data = await res.json();
      if (!res.ok) {
        if (errEl) errEl.textContent = data.error || 'Google sign-in failed.';
        return;
      }
      saveSessionAndGo(data);
    } catch {
      if (errEl) errEl.textContent = 'Network error. Please try again.';
    } finally {
      if (gBtn) {
        gBtn.disabled = false;
        gBtn.classList.remove('is-loading');
        gBtn.innerHTML = origHtml;
      }
    }
  });
});
