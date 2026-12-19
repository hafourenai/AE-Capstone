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

test('HTTP routing keeps public endpoints and HMAC webhooks outside admin authentication', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sambal-routing-'));
  const reservation = http.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const secret = 'routing-test-webhook-secret';
  // Local WAHA stand-in: these tests must never send real WhatsApp messages.
  const waha = http.createServer((_req, res) => {
    res.setHeader('Content-Type', 'application/json');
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
  await t.test('public orders preserve allowed statuses for COD, QRIS and transfer; QRIS payment can be confirmed', async () => {
    const branch = await post('/admin/branches', JSON.stringify({ id: 'payment-test', name: 'Cabang Payment Test', is_open: true }), { Authorization: `Bearer ${token}` });
    assert.equal(branch.status, 201, await branch.text());
    const menu = await fetch(`${base}/admin/menus`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'payment-menu', name: 'Menu Payment', category: 'Test', price: 10000, stock: 20 }) });
    assert.equal(menu.status, 201, await menu.text());
    const createOrder = async paymentMethod => post('/public/orders', JSON.stringify({ customerName: 'Test Customer', customerPhone: '6281234567890', branchId: 'payment-test', items: [{ menuId: 'payment-menu', quantity: 1 }], paymentMethod }));
    const codResponse = await createOrder('COD');
    assert.equal(codResponse.status, 201);
    const cod = await codResponse.json();
    assert.equal(cod.paymentStatus, 'COD_UNPAID');
    assert.equal(cod.status, 'CONFIRMED');
    assert.deepEqual(cod.items[0], { menuId: 'payment-menu', name: 'Menu Payment', menu_name_snapshot: 'Menu Payment', unitPrice: 10000, unit_price_snapshot: 10000, quantity: 1, subtotal: 10000 });
    for (const paymentMethod of ['QRIS', 'TRANSFER']) {
      const response = await createOrder(paymentMethod);
      assert.equal(response.status, 201);
      const order = await response.json();
      assert.equal(order.paymentStatus, 'WAITING_PAYMENT');
      assert.equal(order.status, 'NEW');
      if (paymentMethod === 'QRIS') {
        const confirmed = await post(`/admin/orders/${order.id}/confirm-payment`, '{}', { Authorization: `Bearer ${token}` });
        assert.equal(confirmed.status, 200, await confirmed.text());
        const detail = await fetch(`${base}/admin/orders/${order.id}`, { headers: { Authorization: `Bearer ${token}` } });
        const saved = await detail.json();
        assert.equal(saved.payment_status, 'PAID');
        assert.equal(saved.status, 'PROCESSING');
      }
    }
  });
  await t.test('business info saves optional contacts and exposes them publicly', async () => {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const values = { business_name: 'Test Store', phone: '6281234567890', address: 'Jalan Test', opening_hours: '09-17', instagram: '@teststore', email: 'test@example.test', website: 'https://example.test' };
    const saved = await fetch(`${base}/admin/settings`, { method: 'PUT', headers, body: JSON.stringify(values) });
    assert.equal(saved.status, 200);
    const info = await (await fetch(`${base}/public/info`)).json();
    for (const [key, value] of Object.entries(values)) assert.equal(info[key], value);
  });
  await t.test('payment settings accept 400 KB QRIS payload and remain public; regular settings keep 32 KB limit', async () => {
    const qrisImage = `data:image/png;base64,${Buffer.alloc(300_000, 0x61).toString('base64')}`;
    const config = {
      qrisImage,
      qrisMerchant: 'Sambal Joelid Test',
      adminWhatsapp: '6281234567890',
      paymentInstructions: 'Transfer sesuai total pesanan.',
      bankAccounts: [
        { bankName: 'BCA', accountNumber: '1234567890', accountHolder: 'Sambal Joelid' },
        { bankName: 'Mandiri', accountNumber: '9876543210', accountHolder: 'Sambal Joelid' },
      ],
    };
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const saved = await fetch(`${base}/admin/settings/payment`, { method: 'PUT', headers, body: JSON.stringify(config) });
    assert.equal(saved.status, 200, await saved.text());
    const publicConfig = await fetch(`${base}/public/payment-config`);
    assert.equal(publicConfig.status, 200);
    assert.deepEqual(await publicConfig.json(), config);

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
});
