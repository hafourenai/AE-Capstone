import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { openDatabase } from '../src/database.js';
import { createIntegrationsRouter } from '../src/routes/integrations.js';

async function setup(t, sessions, lastSeen = null) {
  const db = openDatabase(':memory:');
  const app = express();
  app.use((_req, res, next) => { res.locals.db = db; next(); });
  app.use(createIntegrationsRouter({
    env: { wahaSession: 'bot' }, waha: { checkHealth: async () => sessions },
    llm: { healthy: true }, llmHealthCheckedAt: { value: null }, lastWebhookAt: { value: lastSeen },
  }));
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); db.close(); });
  return () => fetch(`http://127.0.0.1:${server.address().port}/admin/integrations/health`);
}

test('health does not report online when only another WAHA session is working', async (t) => {
  const get = await setup(t, [{ name: 'another-bot', status: 'WORKING' }]);
  const response = await get();
  assert.equal(response.status, 503);
  const health = await response.json();
  assert.equal(health.waha, 'OFFLINE');
  assert.equal(health.sessionStatus, 'MISSING');
});

test('health distinguishes old webhook activity from recent traffic', async (t) => {
  const get = await setup(t, [{ name: 'bot', status: 'WORKING' }], '2020-01-01 00:00:00');
  const response = await get();
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.waha, 'ONLINE');
  assert.equal(health.webhook, 'IDLE');
  assert.ok(health.webhookAgeSeconds > 300);
});

test('health reports the selected session and recent webhook activity', async (t) => {
  const get = await setup(t, [{ name: 'bot', status: 'WORKING' }], new Date().toISOString());
  const health = await (await get()).json();
  assert.equal(health.sessionStatus, 'WORKING');
  assert.equal(health.webhook, 'RECEIVING');
  assert.equal(health.degraded, false);
});

for (const status of ['SCAN_QR_CODE', 'STOPPED', 'FAILED', 'STARTING']) {
  test(`health reports a non-working bot session (${status}) as offline`, async (t) => {
    const get = await setup(t, [{ name: 'bot', status }]);
    const response = await get();
    assert.equal(response.status, 503);
    const health = await response.json();
    assert.equal(health.sessionStatus, status);
    assert.equal(health.degraded, true);
  });
}
