/**
 * BriefReady — Lightweight Auth (Login, Sign Up, Demo Credentials).
 * Uses Node.js crypto (scryptSync + timingSafeEqual + HMAC-SHA256 stateless tokens)
 * with zero external dependencies. Pre-seeded with a public demo account for judges.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const AUTH_SECRET = process.env.BRIEFREADY_AUTH_SECRET || 'briefready-round3-stateless-auth-secret';
const DEMO_EMAIL = 'demo@briefready.app';
const DEMO_PASS = 'BriefReady@2026';

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const hash = scryptSync(String(password), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, expectedHex] = String(stored || '').split(':');
  if (!salt || !expectedHex) return false;
  const actual = scryptSync(String(password), salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

const users = new Map();
users.set(DEMO_EMAIL, {
  id: 'demo-user-1',
  name: 'Demo Freelancer',
  email: DEMO_EMAIL,
  role: 'freelancer',
  passwordHash: hashPassword(DEMO_PASS),
});

function signToken(user) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      iat: Date.now(),
    })
  ).toString('base64url');
  const sig = createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

const MAX_USERS = 1000;
const MAX_PASSWORD_LEN = 128;

function saveUser(email, user) {
  if (!users.has(email) && users.size >= MAX_USERS) {
    for (const k of users.keys()) {
      if (k !== DEMO_EMAIL) {
        users.delete(k);
        break;
      }
    }
  }
  users.set(email, user);
}

function signupUser({ name, email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 160);
  const cleanName = (String(name || '').trim() || cleanEmail.split('@')[0]).slice(0, 80);
  const pass = String(password || '');
  if (!/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(cleanEmail)) {
    return { ok: false, status: 400, error: 'Valid email is required.' };
  }
  if (pass.length < 6) {
    return { ok: false, status: 400, error: 'Password must be at least 6 characters.' };
  }
  if (pass.length > MAX_PASSWORD_LEN) {
    return { ok: false, status: 400, error: `Password must be at most ${MAX_PASSWORD_LEN} characters.` };
  }
  if (users.has(cleanEmail)) {
    return { ok: false, status: 409, error: 'An account with this email already exists.' };
  }
  const user = {
    id: `user-${randomBytes(6).toString('hex')}`,
    name: cleanName,
    email: cleanEmail,
    role: 'freelancer',
    passwordHash: hashPassword(pass),
  };
  saveUser(cleanEmail, user);
  return {
    ok: true,
    status: 201,
    token: signToken(user),
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  };
}

function loginUser({ email, password }) {
  const cleanEmail = String(email || '').trim().toLowerCase().slice(0, 160);
  const pass = String(password || '');
  if (!pass || pass.length > MAX_PASSWORD_LEN) {
    return { ok: false, status: 401, error: 'Invalid email or password.' };
  }
  const user = users.get(cleanEmail);
  if (!user || !verifyPassword(pass, user.passwordHash)) {
    return { ok: false, status: 401, error: 'Invalid email or password.' };
  }
  return {
    ok: true,
    status: 200,
    token: signToken(user),
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  };
}

function googleLoginUser({ email, name }) {
  const rawEmail = String(email || DEMO_EMAIL).trim().toLowerCase().slice(0, 160);
  const cleanEmail = /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(rawEmail) ? rawEmail : DEMO_EMAIL;
  const cleanName = (String(name || (cleanEmail === DEMO_EMAIL ? 'Demo Freelancer' : cleanEmail.split('@')[0])).trim()).slice(0, 80);
  let user = users.get(cleanEmail);
  if (!user) {
    user = {
      id: `google-${randomBytes(6).toString('hex')}`,
      name: cleanName,
      email: cleanEmail,
      role: 'freelancer',
      passwordHash: hashPassword(randomBytes(16).toString('hex')),
    };
    saveUser(cleanEmail, user);
  }
  return {
    ok: true,
    status: 200,
    token: signToken(user),
    user: { id: user.id, name: user.name, email: user.email, role: user.role },
  };
}

export { DEMO_EMAIL, DEMO_PASS, signupUser, loginUser, googleLoginUser, verifyToken };
