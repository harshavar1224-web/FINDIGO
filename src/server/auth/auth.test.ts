import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test, { after, before } from 'node:test';
import express from 'express';
import { db } from '../db.ts';
import { apiRouter } from '../routes.ts';

let server: http.Server;
let baseUrl = '';
const createdEmails: string[] = [];

function getSetCookieHeaders(res: Response): string[] {
  const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === 'function') {
    return anyHeaders.getSetCookie();
  }
  const single = res.headers.get('set-cookie');
  return single ? [single] : [];
}

function extractSessionCookie(res: Response): string {
  const cookies = getSetCookieHeaders(res);
  const match = cookies.find((c) => c.startsWith('reclaim_session='));
  assert.ok(match, 'Expected reclaim_session Set-Cookie header');
  return match.split(';')[0];
}

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', apiRouter);

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  for (const email of createdEmails) {
    db.prepare('DELETE FROM profiles WHERE email = ?').run(email);
  }
  if (server) {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test('Google OAuth code, UI, and env variables are completely removed', () => {
  const authPage = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/AuthPage.tsx'), 'utf8');
  const landingPage = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/LandingPage.tsx'), 'utf8');
  const serverEntry = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  const routesFile = fs.readFileSync(path.resolve(process.cwd(), 'src/server/routes.ts'), 'utf8');
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  const pkgJson = fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8');

  assert.equal(authPage.includes('Continue with Google'), false);
  assert.equal(authPage.includes('GoogleLogoIcon'), false);
  assert.equal(authPage.includes('/api/auth/google'), false);
  assert.equal(authPage.includes('DEMO ENVIRONMENT'), false);
  assert.equal(landingPage.includes('Sign in with Google'), false);
  assert.equal(serverEntry.includes('/auth/callback'), false);
  assert.equal(serverEntry.includes('googleOAuth'), false);
  assert.equal(routesFile.includes('/auth/google'), false);
  assert.equal(routesFile.includes('googleOAuth'), false);
  assert.equal(envExample.includes('GOOGLE_CLIENT_ID'), false);
  assert.equal(envExample.includes('GOOGLE_CLIENT_SECRET'), false);
  assert.equal(envExample.includes('EMAIL_PROVIDER_API_KEY'), false);
  assert.equal(pkgJson.includes('google-auth-library'), false);
  assert.equal(fs.existsSync(path.resolve(process.cwd(), 'src/server/auth/googleOAuth.ts')), false);
});

test('SQLite database dropped oauth_states while preserving user profiles', () => {
  const oauthTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'oauth_states'")
    .get();
  assert.equal(oauthTable, undefined);

  const oauthIndex = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_profiles_google_sub'")
    .get();
  assert.equal(oauthIndex, undefined);

  const profileCount = db.prepare('SELECT COUNT(*) as count FROM profiles').get() as { count: number };
  assert.ok(profileCount.count >= 1, 'Expected existing user profiles to remain intact');
});

test('Removed Google OAuth API endpoints return 404', async () => {
  const statusRes = await fetch(`${baseUrl}/api/auth/google/status`);
  assert.equal(statusRes.status, 404);

  const urlRes = await fetch(`${baseUrl}/api/auth/google/url`);
  assert.equal(urlRes.status, 404);

  const verifyRes = await fetch(`${baseUrl}/api/auth/google/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: 'fake-token-value-1234567890' }),
  });
  assert.equal(verifyRes.status, 404);
});

test('Email/password registration, login, session persistence, protected routes, reset, and logout work', async () => {
  const testEmail = `findigo-auth-test-${Date.now()}@example.com`;
  createdEmails.push(testEmail);

  // Reject weak password on register
  const weakRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Test User',
      email: testEmail,
      password: '123',
    }),
  });
  assert.equal(weakRes.status, 400);

  // Register valid account
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Auth Test User',
      email: testEmail,
      password: 'Password123!',
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = (await regRes.json()) as { user: { id: string; email: string; role: string } };
  assert.equal(regBody.user.email, testEmail);
  assert.equal(regBody.user.role, 'user');
  const regCookie = extractSessionCookie(regRes);

  // Duplicate email blocked
  const dupRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Duplicate User',
      email: testEmail,
      password: 'Password123!',
    }),
  });
  assert.equal(dupRes.status, 409);

  // Session persists via /api/auth/me
  const meRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Cookie: regCookie },
  });
  assert.equal(meRes.status, 200);
  const meBody = (await meRes.json()) as { user: { email: string } | null };
  assert.equal(meBody.user?.email, testEmail);

  // Protected route rejects unauthenticated & allows authenticated with CSRF header
  const unauthedProfile = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: JSON.stringify({
      fullName: 'Updated Name',
      contactPreference: 'in_app_only',
      showOverview: false,
    }),
  });
  assert.equal(unauthedProfile.status, 401);

  const authedProfile = await fetch(`${baseUrl}/api/auth/profile`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: regCookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      fullName: 'Auth Test Updated',
      contactPreference: 'in_app_only',
      showOverview: false,
    }),
  });
  assert.equal(authedProfile.status, 200);

  // Non-admin rejected from admin console
  const adminRes = await fetch(`${baseUrl}/api/admin/overview`, {
    headers: { Cookie: regCookie },
  });
  assert.equal(adminRes.status, 403);

  // Wrong password rejected
  const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: 'WrongPassword!' }),
  });
  assert.equal(badLogin.status, 401);

  // Valid login succeeds
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: 'Password123!' }),
  });
  assert.equal(loginRes.status, 200);
  const loginCookie = extractSessionCookie(loginRes);

  // Forgot-password never leaks token in production and says email delivery is unavailable
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const prodForgot = await fetch(`${baseUrl}/api/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail }),
  });
  assert.equal(prodForgot.status, 200);
  const prodForgotBody = (await prodForgot.json()) as { message: string; devResetToken?: string };
  assert.equal(prodForgotBody.devResetToken, undefined);
  assert.equal(prodForgotBody.message.includes('Google'), false);
  assert.ok(prodForgotBody.message.toLowerCase().includes('unavailable'));
  process.env.NODE_ENV = prevNodeEnv;

  // Dev password reset completes end-to-end
  const devForgot = await fetch(`${baseUrl}/api/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail }),
  });
  assert.equal(devForgot.status, 200);
  const devForgotBody = (await devForgot.json()) as { devResetToken?: string };
  assert.ok(devForgotBody.devResetToken);

  const resetRes = await fetch(`${baseUrl}/api/auth/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: devForgotBody.devResetToken,
      newPassword: 'NewPassword456!',
    }),
  });
  assert.equal(resetRes.status, 200);

  const newLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: testEmail, password: 'NewPassword456!' }),
  });
  assert.equal(newLoginRes.status, 200);

  // Logout requires CSRF verification and clears cookie
  const badLogout = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: loginCookie },
  });
  assert.equal(badLogout.status, 403);

  const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: loginCookie, 'X-Requested-With': 'XMLHttpRequest' },
  });
  assert.equal(logoutRes.status, 200);
  const logoutCookies = getSetCookieHeaders(logoutRes);
  assert.ok(logoutCookies.some((c) => c.includes('Max-Age=0')));
});
