import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test, { after, before } from 'node:test';
import express from 'express';
import { db } from '../../server/db.ts';
import { apiRouter } from '../../server/routes.ts';

let server: http.Server;
let baseUrl = '';
const createdEmails: string[] = [];

function extractSessionCookie(res: Response): string {
  const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
  const cookies =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : [res.headers.get('set-cookie') || ''];
  const match = cookies.find((c) => c.startsWith('reclaim_session='));
  assert.ok(match, 'Expected reclaim_session cookie');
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

test('AI Assistant is removed from sidebar and moved to floating bottom-right component', () => {
  const sidebar = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/layout/Sidebar.tsx'),
    'utf8'
  );
  const dashboard = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/DashboardPage.tsx'),
    'utf8'
  );
  const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const floating = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/assistant/FloatingAiAssistant.tsx'),
    'utf8'
  );

  // Sidebar removed Recovery Assistant completely and kept all other tabs
  assert.equal(sidebar.includes('Recovery Assistant'), false);
  assert.equal(sidebar.includes("'agent'"), false);
  assert.equal(dashboard.includes('RecoveryAssistantView'), false);
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/components/dashboard/RecoveryAssistantView.tsx')),
    false
  );

  const expectedSidebarLabels = [
    'Explore',
    'My Lost Items',
    'AI Matches',
    'Verification Center',
    'Recovery Tracker',
    'Messages',
    'Settings',
  ];
  let prevIdx = -1;
  for (const label of expectedSidebarLabels) {
    const idx = sidebar.indexOf(`label: '${label}'`);
    assert.ok(idx > prevIdx, `Expected sidebar item ${label} in order`);
    prevIdx = idx;
  }

  // AppRouter mounts FloatingAiAssistant across authenticated routes
  assert.equal(appTsx.includes('<FloatingAiAssistant'), true);
  assert.equal((appTsx.match(/<FloatingAiAssistant/g) || []).length, 2);

  // FloatingAiAssistant meets UI, context, accessibility, and Midnight Slate specs
  assert.equal(floating.includes('bg-[#1A2D42]'), true);
  assert.equal(floating.includes('Ask FINDIGO AI'), true);
  assert.equal(floating.includes('Ask me anything about FINDIGO...'), true);
  assert.equal(floating.includes('FINDIGO AI Assistant'), true);
  assert.equal(floating.includes("e.key === 'Escape'"), true);
  assert.equal(floating.includes('/api/agent/chat'), true);
  for (const ctx of [
    'explore:',
    'lost:',
    'matches:',
    'verification:',
    'recovery:',
    'messages:',
    'settings:',
  ]) {
    assert.equal(floating.includes(ctx), true, `Missing context config for ${ctx}`);
  }
});

test('POST /api/agent/chat enforces auth, validates input, and returns context-aware replies', async () => {
  // Unauthenticated blocked
  const unauthRes = await fetch(`${baseUrl}/api/agent/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'How do I report a lost item?' }),
  });
  assert.equal(unauthRes.status, 401);

  const email = `assistant-test-${Date.now()}@example.com`;
  createdEmails.push(email);

  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Assistant Tester',
      email,
      password: 'Password123!',
    }),
  });
  assert.equal(regRes.status, 201);
  const cookie = extractSessionCookie(regRes);

  // Reject empty message
  const emptyRes = await fetch(`${baseUrl}/api/agent/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({ message: '   ' }),
  });
  assert.equal(emptyRes.status, 400);

  // Valid request with pageContext and history succeeds
  const chatRes = await fetch(`${baseUrl}/api/agent/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify({
      message: 'How do I verify ownership?',
      pageContext: 'verification',
      history: [{ sender: 'agent', content: 'Welcome to FINDIGO.' }],
    }),
  });
  assert.equal(chatRes.status, 200);
  const chatBody = (await chatRes.json()) as { reply: string; aiAvailable?: boolean };
  assert.ok(typeof chatBody.reply === 'string' && chatBody.reply.length > 10);
  assert.equal(typeof chatBody.aiAvailable, 'boolean');
});
