import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { io as ioClient } from 'socket.io-client';
import Database from 'better-sqlite3';

test('HTTP routing keeps public endpoints and HMAC webhooks outside admin authentication', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sambal-routing-'));
  const reservation = http.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const secret = 'routing-test-webhook-secret';
  // Local WAHA stand-in: these tests must never send real WhatsApp messages.
  let failWahaSend = false;
  const waha = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (failWahaSend) {
      res.statusCode = 502;
      res.end(JSON.stringify({ error: 'WAHA_DOWN' }));
      return;
    }
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise(resolve => waha.listen(0, '127.0.0.1', resolve));
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: {
      ...process.env,
      NODE_ENV: 'test', PORT: String(port),
      CUSTOMER_MODULE_DB_PATH: path.join(directory, 'test.sqlite'),
      JWT_SECRET: 'routing-test-jwt-secret',
      ADMIN_PASSWORD: 'routing-test-password',
      FS_INTEGRATION_ID: 'routing-fs-id',
      FS_INTEGRATION_KEY: 'routing-fs-key',
      CORS_ORIGINS: 'https://sambal-joelid.vercel.app,http://localhost:5173',
      WAHA_API_KEY: 'routing-test-key', WAHA_WEBHOOK_SECRET: secret,
      WAHA_SESSION_NAME: 'routing-test-session', WAHA_BASE_URL: `http://127.0.0.1:${waha.address().port}`,
      WHATSAPP_DEBOUNCE_MS: '0', WHATSAPP_REPLY_DELAY_MIN_MS: '0', WHATSAPP_REPLY_DELAY_MAX_MS: '0',
      AI_BASE_URL: 'http://127.0.0.1:1/v1', GROQ_ENABLED: 'false', GROQ_API_KEYS: '',
      MENU_CSV_URL: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('exit', resolve));
      child.kill();
      await exited;
    }
    await new Promise(resolve => waha.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${port}/api/v1`;
  const deadline = Date.now() + 15_000;
  while (!output.includes('API listening')) {
    assert.equal(child.exitCode, null, output);
    assert.ok(Date.now() < deadline, `API did not start: ${output}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const post = (route, body, headers = {}) => fetch(`${base}${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body,
  });

  await t.test('invalid public order reaches validation, not admin auth', async () => {
    const response = await post('/public/orders', '{}');
    assert.equal(response.status, 422);
    assert.equal((await response.json()).error, 'VALIDATION_ERROR');
  });
  await t.test('invalid public complaint reaches validation', async () => {
    assert.equal((await post('/public/complaints', '{}')).status, 422);
  });
  await t.test('unsigned webhook is rejected by HMAC verification', async () => {
    const response = await post('/integrations/waha/webhook', '{}');
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, 'INVALID_SIGNATURE');
  });
  await t.test('signed webhook is accepted without an admin token', async () => {
    const body = JSON.stringify({ event: 'session.status', session: 'routing-test-session' });
    const response = await post('/integrations/waha/webhook', body, {
      'X-Webhook-Hmac-Algorithm': 'sha512',
      'X-Webhook-Hmac': crypto.createHmac('sha512', secret).update(body).digest('hex'),
    });
    assert.equal(response.status, 200);
  });
  await t.test('all admin route groups still require authentication', async () => {
    for (const route of ['/admin/menus', '/admin/branches', '/admin/settings', '/admin/failed-messages',
      '/admin/orders', '/admin/complaints', '/admin/dashboard', '/admin/whatsapp/conversations', '/admin/integrations/health']) {
      assert.equal((await fetch(`${base}${route}`)).status, 401, route);
    }
  });
  let token;
  await t.test('authenticated admin can access records', async () => {
    const wrongLogin = await post('/auth/login', JSON.stringify({ password: 'wrong-password' }));
    assert.equal(wrongLogin.status, 401);
    assert.equal((await wrongLogin.json()).error, 'INVALID_CREDENTIALS');
    const login = await post('/auth/login', JSON.stringify({ password: 'routing-test-password' }));
    assert.equal(login.status, 200);
    ({ token } = await login.json());
    assert.ok(token);
    const response = await fetch(`${base}/admin/orders`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
  });
  await t.test('public order creation uses the operational order flow without payment fields', async () => {
    const branch = await post('/admin/branches', JSON.stringify({ id: 'order-test', name: 'Cabang Order Test', is_open: true }), { Authorization: `Bearer ${token}` });
    assert.equal(branch.status, 201, await branch.text());
    const menu = await fetch(`${base}/admin/menus`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'order-menu', name: 'Menu Order', category: 'Test', price: 10000, stock: 20 }) });
    assert.equal(menu.status, 201, await menu.text());
    const response = await post('/public/orders', JSON.stringify({ customerName: 'Test Customer', customerPhone: '6281234567890', branchId: 'order-test', items: [{ menuId: 'order-menu', quantity: 1 }], paymentMethod: 'QRIS' }));
    assert.equal(response.status, 201);
    const order = await response.json();
    assert.equal(order.status, 'NEW');
    assert.equal('paymentMethod' in order, false);
    assert.equal('paymentStatus' in order, false);
    assert.deepEqual(order.items[0], { menuId: 'order-menu', name: 'Menu Order', menu_name_snapshot: 'Menu Order', unitPrice: 10000, unit_price_snapshot: 10000, quantity: 1, subtotal: 10000 });
    const detail = await fetch(`${base}/admin/orders/${order.id}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(detail.status, 200);
    assert.equal('payment_status' in await detail.json(), false);
    assert.equal((await post(`/admin/orders/${order.id}/confirm-payment`, '{}', { Authorization: `Bearer ${token}` })).status, 404);
  });
  await t.test('business info saves optional contacts and exposes them publicly', async () => {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const values = { business_name: 'Test Store', phone: '6281234567890', address: 'Jalan Test', opening_hours: '09-17', instagram: '@teststore', email: 'test@example.test', website: 'https://example.test' };
    const saved = await fetch(`${base}/admin/settings`, { method: 'PUT', headers, body: JSON.stringify(values) });
    assert.equal(saved.status, 200);
    const info = await (await fetch(`${base}/public/info`)).json();
    for (const [key, value] of Object.entries(values)) assert.equal(info[key], value);
  });
  await t.test('legacy payment endpoints are removed while regular settings remain bounded', async () => {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(`${base}/admin/settings/payment`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/public/payment-config`)).status, 404);
    const oversized = JSON.stringify({ address: 'x'.repeat(41_000) });
    const rejected = await fetch(`${base}/admin/settings`, { method: 'PUT', headers, body: oversized });
    assert.equal(rejected.status, 413);
  });
  await t.test('signed text reaches the real bot and streams inbound and reply to an authenticated admin', async () => {
    const socket = ioClient(`http://127.0.0.1:${port}`, { auth: { token }, reconnection: false });
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Admin socket connection timed out')), 5000);
        socket.on('connect', () => { clearTimeout(timer); resolve(); });
        socket.on('connect_error', error => { clearTimeout(timer); reject(error); });
      });
      const events = [];
      let timer;
      const replyReceived = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Bot reply timed out: ${output}`)), 5000);
        socket.on('whatsapp:message-received', event => {
          events.push(event);
          if (event.sender === 'AI') { clearTimeout(timer); resolve(event); }
        });
      });
      try {
        const body = JSON.stringify({ event: 'message', session: 'routing-test-session', payload: {
          id: 'routing-inbound-1', from: '628123456789@c.us', body: 'halo', fromMe: false,
        } });
        const response = await post('/integrations/waha/webhook', body, {
          'X-Webhook-Hmac-Algorithm': 'sha512',
          'X-Webhook-Hmac': crypto.createHmac('sha512', secret).update(body).digest('hex'),
        });
        assert.equal(response.status, 200);
        const reply = await replyReceived;
        assert.equal(events[0].sender, 'CUSTOMER');
        const conversation = await (await fetch(`${base}/admin/whatsapp/conversations/${reply.conversationId}`, {
          headers: { Authorization: `Bearer ${token}` },
        })).json();
        assert.equal(conversation.messages[0].content, 'halo');
        assert.equal(conversation.messages[1].sender_type, 'AI');
        assert.ok(conversation.messages[1].content.length > 0);
      } finally {
        clearTimeout(timer);
        // Consume any pending rejection if an earlier HTTP assertion failed.
        replyReceived.catch(() => {});
      }
    } finally {
      socket.close();
    }
  });

  await t.test('passwordless /panel/whatsapp allows whitelisted origins and rejects disallowed origins', async () => {
    const blocked = await fetch(`${base}/panel/whatsapp/conversations`, {
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blocked.status, 403);

    const allowed = await fetch(`${base}/panel/whatsapp/conversations`, {
      headers: { Origin: 'https://sambal-joelid.vercel.app' },
    });
    assert.equal(allowed.status, 200);
    const list = await allowed.json();
    assert.ok(Array.isArray(list.data));
    assert.ok(list.data.length >= 1);
    const testDb = new Database(path.join(directory, 'test.sqlite'));
    const complaintConversationId = testDb.prepare("INSERT INTO whatsapp_conversations(phone, chat_id, customer_name) VALUES ('628123450000', '628123450000@c.us', 'Test Keluhan')").run().lastInsertRowid;
    const complaintId = testDb.prepare("INSERT INTO customer_complaints(reference_number, customer_name, customer_phone, description, status, source, whatsapp_conversation_id) VALUES ('CMP-ROUTING', 'Test Keluhan', '628123450000', 'Makanan dingin', 'NEW', 'WHATSAPP', ?)").run(complaintConversationId).lastInsertRowid;
    testDb.close();
    const complaintListResponse = await fetch(`${base}/panel/whatsapp/complaints?period=all`, { headers: { Origin: 'https://sambal-joelid.vercel.app' } });
    assert.equal(complaintListResponse.status, 200);
    const complaintList = await complaintListResponse.json();
    assert.equal(complaintList.data.length, 1);
    assert.equal(complaintList.data[0].id, Number(complaintId));
    const complaintUpdate = await fetch(`${base}/panel/whatsapp/complaints/${complaintList.data[0].id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: 'https://sambal-joelid.vercel.app' },
      body: JSON.stringify({ status: 'IN_REVIEW', notifyCustomer: false }),
    });
    assert.equal(complaintUpdate.status, 200);
    const updatedDb = new Database(path.join(directory, 'test.sqlite'));
    assert.equal(updatedDb.prepare('SELECT status FROM customer_complaints WHERE id=?').get(complaintId).status, 'IN_REVIEW');
    updatedDb.close();
    const convId = list.data[0].id;
    assert.equal(list.data[0].phone, undefined);
    assert.equal(list.data[0].phone_masked_label, 'Nomor disamarkan');

    const templatesRes = await fetch(`${base}/panel/whatsapp/templates`, {
      headers: { Origin: 'https://sambal-joelid.vercel.app' },
    });
    assert.equal(templatesRes.status, 200);
    assert.ok((await templatesRes.json()).data.length >= 3);

    const botTemplateDelete = await fetch(`${base}/panel/whatsapp/bot-templates/alamat_belum_diatur`, {
      method: 'DELETE',
      headers: { Origin: 'https://sambal-joelid.vercel.app' },
    });
    assert.equal(botTemplateDelete.status, 200);
    assert.equal((await botTemplateDelete.json()).data.some((item) => item.key === 'alamat_belum_diatur'), false);

    const branchCreate = await fetch(`${base}/panel/whatsapp/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://sambal-joelid.vercel.app' },
      body: JSON.stringify({ name: 'Cabang Panel Test', address: 'Jalan Test 1', is_open: true }),
    });
    assert.equal(branchCreate.status, 201);
    const createdBranch = (await branchCreate.json()).data;
    const branchUpdate = await fetch(`${base}/panel/whatsapp/branches/${createdBranch.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: 'https://sambal-joelid.vercel.app' },
      body: JSON.stringify({ name: 'Cabang Panel Updated', is_open: false }),
    });
    assert.equal(branchUpdate.status, 200);
    assert.equal((await branchUpdate.json()).data.is_open, 0);
    const branchDelete = await fetch(`${base}/panel/whatsapp/branches/${createdBranch.id}`, {
      method: 'DELETE',
      headers: { Origin: 'https://sambal-joelid.vercel.app' },
    });
    assert.equal(branchDelete.status, 200);
    assert.equal((await branchDelete.json()).deleted, true);

    const noteRes = await fetch(`${base}/panel/whatsapp/conversations/${convId}/notes`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: 'https://sambal-joelid.vercel.app' },
      body: JSON.stringify({ internalNotes: 'Pelanggan VIP' }),
    });
    assert.equal(noteRes.status, 200);

    const resolveRes = await fetch(`${base}/panel/whatsapp/conversations/${convId}/resolve`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: 'https://sambal-joelid.vercel.app' },
      body: JSON.stringify({ resolved: true }),
    });
    assert.equal(resolveRes.status, 200);

    const detail = await (await fetch(`${base}/panel/whatsapp/conversations/${convId}`, {
      headers: { Origin: 'https://sambal-joelid.vercel.app' },
    })).json();
    assert.equal(detail.internal_notes, 'Pelanggan VIP');
    assert.equal(detail.is_resolved, true);
  });

  await t.test('FS integration endpoint requires valid ID and Key headers', async () => {
    const unauthorized = await post('/integrations/fs/messages', JSON.stringify({
      customerPhone: '628199999999',
      message: 'Tes unauthorized',
    }));
    assert.equal(unauthorized.status, 401);

    const authorized = await post('/integrations/fs/messages', JSON.stringify({
      customerPhone: '628199999999',
      customerName: 'Budi FS',
      message: 'Halo Kak Budi, pesanan dari web diterima!',
      internalNote: 'Order web #FS-001',
    }), {
      'X-Integration-Id': 'routing-fs-id',
      'X-Integration-Key': 'routing-fs-key',
    });
    assert.equal(authorized.status, 201);
    const body = await authorized.json();
    assert.equal(body.ok, true);
    assert.equal(body.deliveryStatus, 'SENT');
    assert.ok(body.conversationId);

    const detail = await (await fetch(`${base}/panel/whatsapp/conversations/${body.conversationId}`, {
      headers: { Origin: 'https://sambal-joelid.vercel.app' },
    })).json();
    assert.equal(detail.customer_name, 'Budi FS');
    assert.equal(detail.internal_notes, 'Order web #FS-001');
    assert.equal(detail.messages.at(-1).content, 'Halo Kak Budi, pesanan dari web diterima!');
  });

  await t.test('panel reply persists FAILED status when WAHA is unreachable', async () => {
    failWahaSend = true;
    try {
      const list = await (await fetch(`${base}/panel/whatsapp/conversations`, {
        headers: { Origin: 'https://sambal-joelid.vercel.app' },
      })).json();
      const convId = list.data[0].id;
      const sendRes = await fetch(`${base}/panel/whatsapp/conversations/${convId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://sambal-joelid.vercel.app' },
        body: JSON.stringify({ content: 'Tes balasan saat WAHA mati' }),
      });
      assert.equal(sendRes.status, 200);
      const result = await sendRes.json();
      assert.equal(result.ok, false);
      assert.equal(result.deliveryStatus, 'FAILED');
      assert.equal(result.message.delivery_status, 'FAILED');
      assert.equal(result.message.content, 'Tes balasan saat WAHA mati');
    } finally {
      failWahaSend = false;
    }
  });
});
