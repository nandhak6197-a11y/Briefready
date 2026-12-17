const AUTH_TOKEN_KEY = 'briefready_auth_token_v1';
const AUTH_USER_KEY = 'briefready_auth_user_v1';

function saveSessionAndGo(data) {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, data.token);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
  } catch {}
  location.href = '/';
}

document.addEventListener('DOMContentLoaded', () => {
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

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (errEl) { errEl.style.color = '#fca5a5'; errEl.textContent = ''; }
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
        return;
      }
      saveSessionAndGo(data);
    } catch {
      if (errEl) errEl.textContent = 'Network error. Please try again.';
    }
  });

  document.getElementById('googleBtn')?.addEventListener('click', async () => {
    if (errEl) { errEl.style.color = '#fca5a5'; errEl.textContent = ''; }
    const typedEmail = (document.getElementById('authEmail')?.value || '').trim();
    const email = /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(typedEmail) ? typedEmail : 'demo@briefready.app';
    try {
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (errEl) errEl.textContent = data.error || 'Google sign-in failed.';
        return;
      }
      saveSessionAndGo(data);
    } catch {
      if (errEl) errEl.textContent = 'Network error. Please try again.';
    }
  });
});
