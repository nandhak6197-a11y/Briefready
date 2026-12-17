import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_EMAIL, DEMO_PASS, signupUser, loginUser, googleLoginUser, verifyToken } from '../lib/auth.js';

test('Demo account logs in and issues a verifiable HMAC token', () => {
  const res = loginUser({ email: DEMO_EMAIL, password: DEMO_PASS });
  assert.equal(res.ok, true);
  assert.equal(res.user.email, DEMO_EMAIL);
  const claims = verifyToken(res.token);
  assert.equal(claims?.email, DEMO_EMAIL);
});

test('Invalid password is rejected', () => {
  const res = loginUser({ email: DEMO_EMAIL, password: 'wrong-password' });
  assert.equal(res.ok, false);
  assert.equal(res.status, 401);
});

test('Signup creates a new account and rejects duplicate emails', () => {
  const email = `judge_${Date.now()}@briefready.app`;
  const created = signupUser({ name: 'Judge Tester', email, password: 'Password123' });
  assert.equal(created.ok, true);
  assert.equal(created.status, 201);
  assert.ok(verifyToken(created.token));

  const dup = signupUser({ name: 'Judge Tester', email, password: 'Password123' });
  assert.equal(dup.ok, false);
  assert.equal(dup.status, 409);
});

test('Tampered token fails verification', () => {
  const res = loginUser({ email: DEMO_EMAIL, password: DEMO_PASS });
  const tampered = res.token.slice(0, -1) + (res.token.slice(-1) === 'a' ? 'b' : 'a');
  assert.equal(verifyToken(tampered), null);
});

test('Google sign-in issues valid token for existing or new user', () => {
  const res = googleLoginUser({ email: 'judge.google@gmail.com' });
  assert.equal(res.ok, true);
  assert.equal(res.user.email, 'judge.google@gmail.com');
  assert.ok(verifyToken(res.token));
});
