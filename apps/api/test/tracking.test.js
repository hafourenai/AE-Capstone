import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Server } from 'socket.io';
import { io as ioClient } from 'socket.io-client';
import { complaintTransitions, openDatabase, orderTransitions } from '../src/database.js';
import { TemplateStore } from '../src/templates.js';
import { OrderComplaintBridge } from '../src/services/orderComplaintBridge.js';
import {
  applyStatusUpdate,
  buildTrackingUrl,
  dispatchWhatsAppNotification,
  getPublicTrackingRecord,
  getStatusHistory,
  maskCustomerName,
  maskCustomerPhone,
  registerTrackingNamespace,
} from '../src/services/tracking.js';

function createTempDb(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sambal-joelid-track-'));
  const db = openDatabase(path.join(dir, 'test.sqlite'));
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return db;
}

function seedMenuAndBranch(db) {
  db.prepare("INSERT OR IGNORE INTO branches(id, name, address, active, is_open) VALUES ('pusat', 'Cabang Pusat', 'Jl. Merdeka No. 1', 1, 1)").run();
  db.prepare("INSERT OR IGNORE INTO menus(id, name, category, price, stock, active) VALUES ('ayam-geprek', 'Ayam Geprek', 'Paket Ayam', 20000, 10, 1)").run();
  db.prepare("UPDATE business_settings SET value = '081299990000' WHERE key = 'phone'").run();
}

function createOrder(db, overrides = {}) {
  const reference = overrides.reference || `ORD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const token = overrides.token === undefined ? `tok-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}` : overrides.token;
  const phone = overrides.phone || '081234567890';
  const status = overrides.status || 'NEW';
  const source = overrides.source || 'WEB';
  const conversationId = overrides.conversationId ?? null;
  const result = db.prepare(`
    INSERT INTO customer_orders(
      reference_number, customer_name, customer_phone, branch_id, notes, total_amount,
      status, source, whatsapp_conversation_id, tracking_token, status_note, created_at, updated_at
    ) VALUES (?, ?, ?, 'pusat', ?, 40000, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `).run(reference, overrides.name || 'Aldi Nova', phone, overrides.notes || 'Sambal dipisah', status, source, conversationId, token, overrides.statusNote || null);

  const id = Number(result.lastInsertRowid);
  db.prepare(`
    INSERT INTO customer_order_items(order_id, menu_id, menu_name_snapshot, unit_price_snapshot, quantity, subtotal)
    VALUES (?, 'ayam-geprek', 'Ayam Geprek', 20000, 2, 40000)
  `).run(id);
  if (overrides.withHistory !== false) {
    db.prepare("INSERT INTO order_status_history(order_id, status, note, actor, created_at) VALUES (?, 'NEW', NULL, 'CUSTOMER', CURRENT_TIMESTAMP)").run(id);
  }
  return id;
}

function createComplaint(db, overrides = {}) {
  const reference = overrides.reference || `CMP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const token = overrides.token === undefined ? `cmptok-${crypto.randomUUID().replaceAll('-', '').slice(0, 14)}` : overrides.token;
  const phone = overrides.phone || '6281987654321';
  const status = overrides.status || 'NEW';
  const result = db.prepare(`
    INSERT INTO customer_complaints(
      reference_number, customer_name, customer_phone, branch_id, category, description,
      status, admin_notes, source, whatsapp_conversation_id, tracking_token, status_note, created_at, updated_at
    ) VALUES (?, ?, ?, 'pusat', 'PESANAN', 'Sambal kurang satu cup', ?, 'Internal rahasia admin', 'WEB', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
  `).run(reference, overrides.name || 'Siti Aminah', phone, status, overrides.conversationId ?? null, token, overrides.statusNote || null);

  const id = Number(result.lastInsertRowid);
  if (overrides.withHistory !== false) {
    db.prepare("INSERT INTO complaint_status_history(complaint_id, status, note, actor, created_at) VALUES (?, 'NEW', NULL, 'CUSTOMER', CURRENT_TIMESTAMP)").run(id);
  }
  return id;
}

test('tracking helpers: masking and tracking URL generation', () => {
  assert.equal(maskCustomerName('Aldi Nova'), 'A*** N***');
  assert.equal(maskCustomerName('Budi Santoso'), 'B*** S****');
  assert.equal(maskCustomerName(''), 'Pelanggan');
  assert.equal(maskCustomerPhone('081234567890'), '0812••••90');
  assert.equal(maskCustomerPhone('6281234567890'), '6281••••90');
  assert.equal(buildTrackingUrl('https://sambaljoelid.com/', 'ORD-123', 'abc'), 'https://sambaljoelid.com/lacak/ORD-123?t=abc');
  assert.equal(buildTrackingUrl('', 'ORD-123', 'abc'), '');
});

test('tracking DB migration: backfills legacy rows and enforces partial unique token index', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sambal-joelid-legacy-'));
  const dbPath = path.join(dir, 'legacy.sqlite');
  let firstDb = null;
  let migratedDb = null;
  t.after(() => {
    try { firstDb?.close(); } catch {}
    try { migratedDb?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  firstDb = openDatabase(dbPath);
  seedMenuAndBranch(firstDb);
  // Simulasikan insert legacy tanpa token & tanpa history
  const orderId = createOrder(firstDb, { reference: 'ORD-LEGACY-1', token: null, status: 'CONFIRMED', withHistory: false });
  const orderId2 = createOrder(firstDb, { reference: 'ORD-LEGACY-2', token: null, status: 'NEW', withHistory: false });
  firstDb.close();
  firstDb = null;

  // Buka ulang DB -> migrasi backfill otomatis mengisi tracking_token unik dan status history
  migratedDb = openDatabase(dbPath);

  const o1 = migratedDb.prepare('SELECT tracking_token FROM customer_orders WHERE id = ?').get(orderId);
  const o2 = migratedDb.prepare('SELECT tracking_token FROM customer_orders WHERE id = ?').get(orderId2);
  assert.ok(o1.tracking_token && o1.tracking_token.length >= 16);
  assert.ok(o2.tracking_token && o2.tracking_token !== o1.tracking_token);

  const hist = migratedDb.prepare('SELECT status, actor FROM order_status_history WHERE order_id = ? ORDER BY id ASC').all(orderId);
  assert.deepEqual(hist.map(h => h.status), ['NEW', 'CONFIRMED']);
  assert.equal(hist[0].actor, 'SYSTEM');

  // Partial unique index masih mengizinkan NULL ganda, tetapi menolak token duplikat non-NULL
  assert.doesNotThrow(() => {
    createOrder(migratedDb, { reference: 'ORD-NULL-1', token: null });
    createOrder(migratedDb, { reference: 'ORD-NULL-2', token: null });
  });
  assert.throws(() => {
    createOrder(migratedDb, { reference: 'ORD-DUP-TOK', token: o1.tracking_token });
  });
});

test('getPublicTrackingRecord: enforces token / phoneLast4 verification and masks PII', (t) => {
  const db = createTempDb(t);
  seedMenuAndBranch(db);
  createOrder(db, { reference: 'ORD-20261201-TEST1111', token: 'secret-token-1', phone: '081234567890' });
  createComplaint(db, { reference: 'CMP-20261201-TEST2222', token: 'secret-token-2', phone: '6281987654321' });

  // Format salah atau tidak ada -> 404
  assert.equal(getPublicTrackingRecord(db, 'INVALID', {}).status, 404);
  assert.equal(getPublicTrackingRecord(db, 'ORD-20261201-NOPE9999', {}).status, 404);

  // Tanpa token & tanpa phoneLast4 -> 401 VERIFICATION_REQUIRED
  const needAuth = getPublicTrackingRecord(db, 'ord-20261201-test1111', {});
  assert.equal(needAuth.ok, false);
  assert.equal(needAuth.status, 401);
  assert.equal(needAuth.error, 'VERIFICATION_REQUIRED');

  // Token salah / last4 salah -> 403 INVALID_VERIFICATION
  const wrongToken = getPublicTrackingRecord(db, 'ORD-20261201-TEST1111', { token: 'wrong' });
  assert.equal(wrongToken.status, 403);
  assert.equal(wrongToken.error, 'INVALID_VERIFICATION');

  const wrongPhone = getPublicTrackingRecord(db, 'ORD-20261201-TEST1111', { phoneLast4: '0000' });
  assert.equal(wrongPhone.status, 403);

  // Token valid -> 200 dengan PII termasking
  const byToken = getPublicTrackingRecord(db, 'ORD-20261201-TEST1111', { token: 'secret-token-1' });
  assert.equal(byToken.ok, true);
  assert.equal(byToken.payload.type, 'order');
  assert.equal(byToken.payload.customerNameMasked, 'A*** N***');
  assert.equal(byToken.payload.customerPhoneMasked, '0812••••90');
  assert.equal(byToken.payload.items.length, 1);
  assert.equal(byToken.payload.branch.name, 'Cabang Pusat');
  assert.equal(byToken.payload.contact.phone, '081299990000');
  assert.equal(byToken.payload.tracking_token, undefined);
  assert.equal(byToken.payload.customer_phone, undefined);

  // phoneLast4 valid -> 200
  const byLast4 = getPublicTrackingRecord(db, 'ORD-20261201-TEST1111', { phoneLast4: '7890' });
  assert.equal(byLast4.ok, true);
  assert.equal(byLast4.payload.referenceNumber, 'ORD-20261201-TEST1111');

  // Complaint tidak membocorkan admin_notes
  const cmpByLast4 = getPublicTrackingRecord(db, 'CMP-20261201-TEST2222', { phoneLast4: '4321' });
  assert.equal(cmpByLast4.ok, true);
  assert.equal(cmpByLast4.payload.type, 'complaint');
  assert.equal(cmpByLast4.payload.description, 'Sambal kurang satu cup');
  assert.equal(cmpByLast4.payload.admin_notes, undefined);
  assert.equal(cmpByLast4.payload.adminNotes, undefined);
});

test('getStatusHistory: synthesizes fallback when direct SQL insert omits history rows', (t) => {
  const db = createTempDb(t);
  seedMenuAndBranch(db);
  const id = createOrder(db, { reference: 'ORD-DIRECT-1', status: 'PROCESSING', statusNote: 'Sedang dipanggang', withHistory: false });
  const row = db.prepare('SELECT * FROM customer_orders WHERE id = ?').get(id);
  const hist = getStatusHistory(db, 'order', row);
  assert.deepEqual(hist.map(h => h.status), ['NEW', 'PROCESSING']);
  assert.equal(hist[1].note, 'Sedang dipanggang');
});

test('applyStatusUpdate: validates transitions, idempotency, history, and WA dispatch', async (t) => {
  const db = createTempDb(t);
  seedMenuAndBranch(db);
  const templates = new TemplateStore(db);

  // Percakapan WhatsApp dengan @lid JID
  const convId = Number(
    db.prepare("INSERT INTO whatsapp_conversations(phone, chat_id, customer_name, state) VALUES ('628111222333', '9876543210@lid', 'Budi WA', 'AI_ACTIVE')").run().lastInsertRowid
  );
  const waOrderId = createOrder(db, {
    reference: 'ORD-20261201-WA0001',
    phone: '628111222333',
    source: 'WHATSAPP',
    conversationId: convId,
  });
  const webOrderId = createOrder(db, {
    reference: 'ORD-20261201-WEB001',
    phone: '085566778899',
    source: 'WEB',
    conversationId: null,
  });
  const cmpId = createComplaint(db, {
    reference: 'CMP-20261201-CMP001',
    phone: '085566778899',
  });

  const sentMessages = [];
  const adminEvents = [];
  const trackEvents = [];
  const waha = {
    sendMessage: async (chatId, text) => { sentMessages.push({ chatId, text }); },
  };
  const io = {
    to: (room) => ({ emit: (ev, payload) => adminEvents.push({ room, ev, payload }) }),
  };
  const trackNs = {
    to: (room) => ({ emit: (ev, payload) => trackEvents.push({ room, ev, payload }) }),
  };

  // Transisi tidak valid: NEW -> COMPLETED -> 422
  const invalid = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: waOrderId, status: 'COMPLETED', note: '', notifyCustomer: true,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.httpStatus, 422);
  assert.equal(invalid.body.error, 'INVALID_STATUS_TRANSITION');
  assert.deepEqual(invalid.body.allowedTransitions, ['CONFIRMED', 'CANCELLED']);

  // Transisi valid: NEW -> CONFIRMED dengan @lid JID tetap terjaga dan state tetap AI_ACTIVE
  const confirmed = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: waOrderId, status: 'CONFIRMED', note: 'Estimasi 15 menit', notifyCustomer: true,
  });
  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.httpStatus, 200);
  assert.equal(confirmed.body.status, 'CONFIRMED');
  assert.equal(confirmed.body.statusNote, 'Estimasi 15 menit');
  assert.deepEqual(confirmed.body.allowedTransitions, ['PROCESSING', 'CANCELLED']);
  assert.equal(confirmed.body.notification.sent, true);
  assert.equal(sentMessages.length, 1);
  assert.equal(sentMessages[0].chatId, '9876543210@lid');
  assert.match(sentMessages[0].text, /ORD-20261201-WA0001/);
  assert.match(sentMessages[0].text, /Estimasi 15 menit/);
  assert.match(sentMessages[0].text, /https:\/\/sambaljoelid\.com\/lacak\/ORD-20261201-WA0001\?t=/);

  const convAfter = db.prepare('SELECT state FROM whatsapp_conversations WHERE id = ?').get(convId);
  assert.equal(convAfter.state, 'AI_ACTIVE');
  const loggedMsg = db.prepare("SELECT direction, sender_type, content FROM whatsapp_messages WHERE conversation_id = ? AND waha_message_id LIKE 'notif-%'").get(convId);
  assert.equal(loggedMsg.direction, 'OUTBOUND');
  assert.equal(loggedMsg.sender_type, 'AI');

  // Idempoten: status & note sama (atau note undefined) -> no-op, tidak kirim WA lagi
  const noop = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: waOrderId, status: 'CONFIRMED', note: undefined, notifyCustomer: true,
  });
  assert.equal(noop.body.unchanged, true);
  assert.equal(noop.body.statusNote, 'Estimasi 15 menit');
  assert.equal(sentMessages.length, 1);

  // Update catatan saja pada status yang sama -> tersimpan tanpa mengirim notifikasi WA transisi
  const noteOnly = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: waOrderId, status: 'CONFIRMED', note: 'Estimasi 20 menit', notifyCustomer: true,
  });
  assert.equal(noteOnly.body.statusNote, 'Estimasi 20 menit');
  assert.equal(noteOnly.body.notification.skipped, true);
  assert.equal(sentMessages.length, 1);

  // Web order (tanpa percakapan WA): buat baris percakapan chat_id = NULL & kirim ke 6285566778899@c.us
  const webConfirmed = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: webOrderId, status: 'CONFIRMED', note: '', notifyCustomer: true,
  });
  assert.equal(webConfirmed.body.notification.sent, true);
  assert.equal(sentMessages[1].chatId, '6285566778899@c.us');
  const webConv = db.prepare("SELECT chat_id, state FROM whatsapp_conversations WHERE phone = '6285566778899'").get();
  assert.equal(webConv.chat_id, null);
  assert.equal(webConv.state, 'AI_ACTIVE');

  // notifyCustomer: false tidak mengirim WA
  const webProcessing = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: webOrderId, status: 'PROCESSING', note: 'Masuk dapur', notifyCustomer: false,
  });
  assert.equal(webProcessing.body.notification.skipped, true);
  assert.equal(sentMessages.length, 2);

  // WAHA gagal -> DB & Socket tetap berhasil dengan 200
  const failingWaha = { sendMessage: async () => { throw new Error('WAHA_DOWN'); } };
  const webCancelled = await applyStatusUpdate({
    db, waha: failingWaha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: webOrderId, status: 'CANCELLED', note: 'Stok habis', notifyCustomer: true,
  });
  assert.equal(webCancelled.httpStatus, 200);
  assert.equal(webCancelled.body.status, 'CANCELLED');
  assert.equal(webCancelled.body.notification.sent, false);
  assert.match(webCancelled.body.notification.reason, /WAHA_DOWN/);

  // Complaint lifecycle: NEW -> IN_REVIEW -> RESOLVED (422 ditolak karena harus IN_PROGRESS dulu)
  const cmpInvalid = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'complaint', table: 'customer_complaints', transitions: complaintTransitions, event: 'complaint:updated',
    id: cmpId, status: 'RESOLVED', note: '', notifyCustomer: true,
  });
  assert.equal(cmpInvalid.httpStatus, 422);

  const cmpReview = await applyStatusUpdate({
    db, waha, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'complaint', table: 'customer_complaints', transitions: complaintTransitions, event: 'complaint:updated',
    id: cmpId, status: 'IN_REVIEW', note: 'Sedang dicek tim cabang', notifyCustomer: true,
  });
  assert.equal(cmpReview.httpStatus, 200);
  assert.equal(cmpReview.body.notification.sent, true);
  assert.ok(trackEvents.some(e => e.room === 'track:CMP-20261201-CMP001' && e.ev === 'track:updated'));
  assert.ok(adminEvents.some(e => e.room === 'admins' && e.ev === 'complaint:updated'));
});

test('dispatchWhatsAppNotification: preserves WAITING_ADMIN state', async (t) => {
  const db = createTempDb(t);
  const convId = Number(
    db.prepare("INSERT INTO whatsapp_conversations(phone, chat_id, state) VALUES ('628777888999', '628777888999@c.us', 'WAITING_ADMIN')").run().lastInsertRowid
  );
  const res = await dispatchWhatsAppNotification({
    db,
    waha: { sendMessage: async () => {} },
    io: null,
    conversationId: convId,
    customerPhone: '628777888999',
    text: 'Pesanan Anda sedang diproses',
  });
  assert.equal(res.sent, true);
  assert.equal(db.prepare('SELECT state FROM whatsapp_conversations WHERE id = ?').get(convId).state, 'WAITING_ADMIN');
});

test('registerTrackingNamespace: authenticates /track sockets and streams live updates', async (t) => {
  const db = createTempDb(t);
  seedMenuAndBranch(db);
  const templates = new TemplateStore(db);
  const orderId = createOrder(db, {
    reference: 'ORD-20261201-LIVE01',
    token: 'live-secret-token',
    phone: '081234509876',
  });

  const server = http.createServer();
  const io = new Server(server, { cors: { origin: '*' } });
  const trackNs = registerTrackingNamespace(io, db);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  t.after(async () => {
    io.close();
    await new Promise((resolve) => server.close(resolve));
  });

  // Koneksi tanpa token/phoneLast4 ditolak
  await assert.rejects(
    () => new Promise((resolve, reject) => {
      const c = ioClient(`${baseUrl}/track`, { auth: { reference: 'ORD-20261201-LIVE01' }, reconnection: false });
      c.on('connect', () => { c.close(); resolve(); });
      c.on('connect_error', (err) => { c.close(); reject(err); });
    }),
    (err) => err.message === 'VERIFICATION_REQUIRED'
  );

  // Koneksi dengan token valid menerima payload awal lalu update live saat status berubah
  const events = [];
  const client = ioClient(`${baseUrl}/track`, {
    auth: { reference: 'ORD-20261201-LIVE01', t: 'live-secret-token' },
    reconnection: false,
  });
  t.after(() => client.close());

  await new Promise((resolve, reject) => {
    client.on('track:updated', (payload) => {
      events.push(payload);
      if (events.length === 1) resolve();
    });
    client.on('connect_error', reject);
  });

  assert.equal(events[0].status, 'NEW');

  const liveUpdatePromise = new Promise((resolve) => {
    client.on('track:updated', (payload) => {
      if (payload.status === 'CONFIRMED') resolve(payload);
    });
  });

  await applyStatusUpdate({
    db, waha: null, io, trackNs, templates, publicWebUrl: 'https://sambaljoelid.com',
    kind: 'order', table: 'customer_orders', transitions: orderTransitions, event: 'order:updated',
    id: orderId, status: 'CONFIRMED', note: 'Segera disiapkan', notifyCustomer: false,
  });

  const livePayload = await liveUpdatePromise;
  assert.equal(livePayload.status, 'CONFIRMED');
  assert.equal(livePayload.statusNote, 'Segera disiapkan');
  assert.deepEqual(livePayload.history.map(h => h.status), ['NEW', 'CONFIRMED']);
});

test('OrderComplaintBridge: stores tracking_token, initial history, and trackingUrl', (t) => {
  const db = createTempDb(t);
  seedMenuAndBranch(db);
  const convId = Number(
    db.prepare("INSERT INTO whatsapp_conversations(phone, chat_id) VALUES ('62812000111', '62812000111@c.us')").run().lastInsertRowid
  );
  const bridge = new OrderComplaintBridge(
    db,
    { sendMessage: async () => {} },
    { to: () => ({ emit: () => {} }) },
    { publicWebUrl: 'https://sambaljoelid.com' }
  );

  const order = bridge.createOrderFromConfirmation(convId, 'Rina', '62812000111', 'pusat', [{ menuId: 'ayam-geprek', quantity: 2 }], 'Pedas');
  assert.ok(order.trackingToken);
  assert.equal(order.trackingUrl, `https://sambaljoelid.com/lacak/${order.reference}?t=${order.trackingToken}`);
  assert.equal(db.prepare('SELECT status FROM order_status_history WHERE order_id = ?').get(order.id).status, 'NEW');

  const cmp = bridge.createComplaint(convId, 'Rina', '62812000111', 'pusat', 'PESANAN', 'Kurang sambal');
  assert.ok(cmp.trackingToken);
  assert.equal(cmp.trackingUrl, `https://sambaljoelid.com/lacak/${cmp.reference}?t=${cmp.trackingToken}`);
  assert.equal(db.prepare('SELECT status FROM complaint_status_history WHERE complaint_id = ?').get(cmp.id).status, 'NEW');
});
