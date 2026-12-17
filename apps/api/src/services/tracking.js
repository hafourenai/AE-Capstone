import crypto from 'node:crypto';
import { normalizePhoneNumber } from '../webhook.js';
import { formatRupiah } from '../templates.js';

export const STATUS_LABELS = {
  NEW: 'Baru',
  CONFIRMED: 'Dikonfirmasi',
  PROCESSING: 'Diproses',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
  IN_REVIEW: 'Ditinjau',
  IN_PROGRESS: 'Ditangani',
  RESOLVED: 'Terselesaikan',
  CLOSED: 'Ditutup',
};

export const ORDER_STATUS_TEMPLATE_KEYS = {
  CONFIRMED: 'notif_order_confirmed',
  PROCESSING: 'notif_order_processing',
  COMPLETED: 'notif_order_completed',
  CANCELLED: 'notif_order_cancelled',
};

export const COMPLAINT_STATUS_TEMPLATE_KEYS = {
  IN_REVIEW: 'notif_complaint_in_review',
  IN_PROGRESS: 'notif_complaint_in_progress',
  RESOLVED: 'notif_complaint_resolved',
  CLOSED: 'notif_complaint_closed',
};

export function generateTrackingToken() {
  return crypto.randomBytes(12).toString('hex');
}

export function buildTrackingUrl(publicWebUrl, reference, trackingToken) {
  const base = String(publicWebUrl || '').trim().replace(/\/+$/, '');
  if (!base || !reference) return '';
  const refPath = encodeURIComponent(reference);
  if (!trackingToken) return `${base}/lacak/${refPath}`;
  return `${base}/lacak/${refPath}?t=${encodeURIComponent(trackingToken)}`;
}

export function formatTrackLinkSection(trackingUrl, templates) {
  return trackingUrl && templates ? templates.render('tautan_pelacakan', { url: trackingUrl }) : '';
}

export function formatStatusNoteSection(note, templates) {
  const cleaned = String(note || '').trim();
  return cleaned && templates ? templates.render('catatan_status', { catatan: cleaned }) : '';
}

export function maskCustomerName(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'Pelanggan';
  return words.map((word) => {
    if (word.length <= 1) return `${word}*`;
    return `${word[0]}${'*'.repeat(Math.min(4, word.length - 1))}`;
  }).join(' ');
}

export function maskCustomerPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length <= 4) return '••••';
  return `${digits.slice(0, 4)}••••${digits.slice(-2)}`;
}

export function ensureTrackingToken(db, table, id, existingToken) {
  if (existingToken) return existingToken;
  const token = generateTrackingToken();
  db.prepare(`UPDATE ${table} SET tracking_token = ? WHERE id = ?`).run(token, id);
  return token;
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (!bufA.length || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getStatusHistory(db, kind, record) {
  const isOrder = kind === 'order';
  const rows = isOrder
    ? db.prepare('SELECT id, status, note, actor, created_at FROM order_status_history WHERE order_id = ? ORDER BY created_at ASC, id ASC').all(record.id)
    : db.prepare('SELECT id, status, note, actor, created_at FROM complaint_status_history WHERE complaint_id = ? ORDER BY created_at ASC, id ASC').all(record.id);

  if (rows.length > 0) return rows;

  const fallback = [{
    id: 0,
    status: 'NEW',
    note: record.status === 'NEW' ? (record.status_note || null) : null,
    actor: 'SYSTEM',
    created_at: record.created_at,
  }];
  if (record.status && record.status !== 'NEW') {
    fallback.push({
      id: 1,
      status: record.status,
      note: record.status_note || null,
      actor: 'SYSTEM',
      created_at: record.updated_at || record.created_at,
    });
  }
  return fallback;
}

export function buildPublicTrackingPayload(db, kind, row) {
  const isOrder = kind === 'order';
  const historyRows = getStatusHistory(db, kind, row);
  const settings = Object.fromEntries(
    db.prepare("SELECT key, value FROM business_settings WHERE key IN ('business_name', 'phone', 'opening_hours', 'address', 'instagram', 'email', 'website')").all().map((r) => [r.key, r.value])
  );

  const items = isOrder
    ? db.prepare('SELECT menu_name_snapshot, unit_price_snapshot, quantity, subtotal FROM customer_order_items WHERE order_id = ? ORDER BY id ASC').all(row.id)
      .map((item) => ({
        name: item.menu_name_snapshot,
        unitPrice: item.unit_price_snapshot,
        quantity: item.quantity,
        subtotal: item.subtotal,
      }))
    : [];

  return {
    type: kind,
    referenceNumber: row.reference_number,
    status: row.status,
    statusLabel: STATUS_LABELS[row.status] || row.status,
    statusNote: row.status_note || null,
    customerNameMasked: maskCustomerName(row.customer_name),
    customerPhoneMasked: maskCustomerPhone(row.customer_phone),
    branch: row.branch_id
      ? { id: row.branch_id, name: row.branch_name || row.branch_id, address: row.branch_address || '' }
      : null,
    source: row.source || 'WEB',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(isOrder
      ? { totalAmount: row.total_amount, notes: row.notes || null, items, paymentMethod: row.payment_method || 'COD', paymentStatus: row.payment_status || 'COD_UNPAID', paidAt: row.paid_at || null, customerName: row.customer_name, customerPhone: row.customer_phone }
      : { category: row.category || null, description: row.description || '' }),
    history: historyRows.map((entry) => ({
      status: entry.status,
      statusLabel: STATUS_LABELS[entry.status] || entry.status,
      note: entry.note || null,
      createdAt: entry.created_at,
    })),
    contact: {
      businessName: settings.business_name || 'Sambal Joelid',
      phone: settings.phone || '',
      openingHours: settings.opening_hours || '',
      address: settings.address || '',
      instagram: settings.instagram || '',
      email: settings.email || '',
      website: settings.website || '',
    },
  };
}

export function getPublicTrackingRecord(db, rawReference, { token = '', phoneLast4 = '' } = {}) {
  const reference = String(rawReference || '').trim().toUpperCase();
  if (!/^(ORD|CMP)-[A-Z0-9-]+$/.test(reference)) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Nomor referensi tidak ditemukan.' };
  }

  const isOrder = reference.startsWith('ORD-');
  const row = isOrder
    ? db.prepare(`
        SELECT o.*, b.name AS branch_name, b.address AS branch_address
        FROM customer_orders o
        LEFT JOIN branches b ON b.id = o.branch_id
        WHERE UPPER(o.reference_number) = ?
      `).get(reference)
    : db.prepare(`
        SELECT c.*, b.name AS branch_name, b.address AS branch_address
        FROM customer_complaints c
        LEFT JOIN branches b ON b.id = c.branch_id
        WHERE UPPER(c.reference_number) = ?
      `).get(reference);

  if (!row) {
    return { ok: false, status: 404, error: 'NOT_FOUND', message: 'Nomor referensi tidak ditemukan.' };
  }

  const cleanToken = String(token || '').trim();
  const rawLast4 = String(phoneLast4 || '').trim();
  const cleanLast4 = rawLast4.replace(/\D/g, '');

  if (!cleanToken && !rawLast4) {
    return {
      ok: false,
      status: 401,
      error: 'VERIFICATION_REQUIRED',
      type: isOrder ? 'order' : 'complaint',
      referenceNumber: row.reference_number,
      message: 'Masukkan 4 digit terakhir nomor WhatsApp atau gunakan tautan pelacakan yang valid.',
    };
  }

  const tokenMatches = Boolean(cleanToken && row.tracking_token && timingSafeEqualStr(cleanToken, String(row.tracking_token)));
  const normalizedPhoneLast4 = normalizePhoneNumber(row.customer_phone).slice(-4);
  const rawPhoneLast4 = String(row.customer_phone || '').replace(/\D/g, '').slice(-4);
  const phoneMatches = cleanLast4.length === 4 && (normalizedPhoneLast4 === cleanLast4 || rawPhoneLast4 === cleanLast4);

  if (!tokenMatches && !phoneMatches) {
    return {
      ok: false,
      status: 403,
      error: 'INVALID_VERIFICATION',
      type: isOrder ? 'order' : 'complaint',
      referenceNumber: row.reference_number,
      message: 'Kode verifikasi atau 4 digit terakhir nomor WhatsApp tidak cocok.',
    };
  }

  return {
    ok: true,
    kind: isOrder ? 'order' : 'complaint',
    row,
    payload: buildPublicTrackingPayload(db, isOrder ? 'order' : 'complaint', row),
  };
}

export function renderStatusNotificationText({ templates, kind, row, branchName, trackingUrl, templateKey }) {
  const key = templateKey || (kind === 'order' ? ORDER_STATUS_TEMPLATE_KEYS[row.status] : COMPLAINT_STATUS_TEMPLATE_KEYS[row.status]);
  if (!key || !templates) return '';
  const totalStr = kind === 'order' ? formatRupiah(row.total_amount).replace(/^Rp/, 'Rp ') : '';
  const noteText = String(row.status_note || '').trim();
  const vars = {
    nama: row.customer_name || 'Pelanggan',
    referensi: row.reference_number,
    cabang: branchName || row.branch_name || row.branch_id || '-',
    total: totalStr,
    status: STATUS_LABELS[row.status] || row.status,
    catatan: noteText,
    alasan: noteText,
    catatan_section: formatStatusNoteSection(noteText, templates),
    lacak_url: trackingUrl || '',
    lacak_section: formatTrackLinkSection(trackingUrl, templates),
  };
  return templates.render(key, vars);
}

export async function dispatchWhatsAppNotification({
  db,
  waha,
  io,
  conversationId = null,
  customerPhone,
  customerName = '',
  text,
  timeoutMs = 5000,
}) {
  if (!text) return { sent: false, reason: 'EMPTY_TEXT' };
  if (!waha || typeof waha.sendMessage !== 'function') {
    return { sent: false, reason: 'WAHA_UNAVAILABLE' };
  }

  const normalizedPhone = normalizePhoneNumber(customerPhone);
  let conv = conversationId
    ? db.prepare('SELECT id, chat_id, phone FROM whatsapp_conversations WHERE id = ?').get(conversationId)
    : null;
  if (!conv && normalizedPhone) {
    conv = db.prepare('SELECT id, chat_id, phone FROM whatsapp_conversations WHERE phone = ?').get(normalizedPhone);
  }

  const targetChatId = conv?.chat_id || (normalizedPhone ? `${normalizedPhone}@c.us` : null);
  if (!targetChatId) {
    return { sent: false, reason: 'NO_VALID_RECIPIENT' };
  }

  try {
    await Promise.race([
      waha.sendMessage(targetChatId, text),
      new Promise((_, reject) => setTimeout(() => reject(new Error('WAHA_TIMEOUT')), timeoutMs)),
    ]);
  } catch (error) {
    return { sent: false, reason: error.message || 'WAHA_SEND_FAILED' };
  }

  try {
    let convId = conv?.id || null;
    if (!convId && normalizedPhone) {
      db.prepare(
        "INSERT INTO whatsapp_conversations(phone, chat_id, customer_name, state, last_message_at, created_at, updated_at) VALUES (?, NULL, ?, 'AI_ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT(phone) DO NOTHING"
      ).run(normalizedPhone, customerName || null);
      convId = db.prepare('SELECT id FROM whatsapp_conversations WHERE phone = ?').get(normalizedPhone)?.id || null;
    }
    if (convId) {
      db.prepare(
        'INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, created_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
      ).run(convId, `notif-${crypto.randomUUID()}`, 'OUTBOUND', 'AI', text);
      db.prepare('UPDATE whatsapp_conversations SET last_message_at = CURRENT_TIMESTAMP WHERE id = ?').run(convId);
      io?.to?.('admins')?.emit('whatsapp:message-received', { conversationId: convId, sender: 'AI' });
    }
  } catch (logError) {
    console.error('[WA Notification Log Error]', logError.message);
  }

  return { sent: true, chatId: targetChatId };
}

export async function applyStatusUpdate({
  db,
  waha,
  io,
  trackNs,
  templates,
  publicWebUrl,
  kind,
  table,
  transitions,
  event,
  id,
  status,
  note,
  notifyCustomer = true,
}) {
  const item = db.prepare(`
    SELECT t.*, b.name AS branch_name, b.address AS branch_address
    FROM ${table} t
    LEFT JOIN branches b ON b.id = t.branch_id
    WHERE t.id = ?
  `).get(id);
  if (!item) return { ok: false, httpStatus: 404 };

  const token = ensureTrackingToken(db, table, item.id, item.tracking_token);
  item.tracking_token = token;
  const trackingUrl = buildTrackingUrl(publicWebUrl, item.reference_number, token);

  const hasNoteField = note !== undefined;
  const cleanedNote = hasNoteField ? (String(note ?? '').trim() || null) : undefined;
  const currentNote = item.status_note || null;
  const sameStatus = status === item.status;
  const sameNote = !hasNoteField || cleanedNote === currentNote;

  if (sameStatus && sameNote) {
    const payload = buildPublicTrackingPayload(db, kind, item);
    return {
      ok: true,
      httpStatus: 200,
      body: {
        ok: true,
        unchanged: true,
        id: item.id,
        referenceNumber: item.reference_number,
        status: item.status,
        statusNote: currentNote,
        history: payload.history,
        allowedTransitions: transitions[item.status] || [],
        trackingUrl,
        notification: { sent: false, skipped: true },
      },
    };
  }

  if (!sameStatus) {
    const allowed = transitions[item.status] || [];
    if (!allowed.includes(status)) {
      return {
        ok: false,
        httpStatus: 422,
        body: {
          error: 'INVALID_STATUS_TRANSITION',
          message: `Status tidak dapat diubah dari ${STATUS_LABELS[item.status] || item.status} ke ${STATUS_LABELS[status] || status}.`,
          currentStatus: item.status,
          allowedTransitions: allowed,
        },
      };
    }
  }

  const nextNote = hasNoteField ? cleanedNote : null;
  const historyTable = kind === 'order' ? 'order_status_history' : 'complaint_status_history';
  const fkCol = kind === 'order' ? 'order_id' : 'complaint_id';

  db.transaction(() => {
    db.prepare(`UPDATE ${table} SET status = ?, status_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .run(status, nextNote, item.id);
    db.prepare(`INSERT INTO ${historyTable}(${fkCol}, status, note, actor, created_at) VALUES (?, ?, ?, 'ADMIN', CURRENT_TIMESTAMP)`)
      .run(item.id, status, nextNote);
  })();

  const updatedRow = db.prepare(`
    SELECT t.*, b.name AS branch_name, b.address AS branch_address
    FROM ${table} t
    LEFT JOIN branches b ON b.id = t.branch_id
    WHERE t.id = ?
  `).get(item.id);
  const publicPayload = buildPublicTrackingPayload(db, kind, updatedRow);

  io?.to?.('admins')?.emit(event, {
    id: updatedRow.id,
    status: updatedRow.status,
    statusNote: updatedRow.status_note || null,
  });
  trackNs?.to?.(`track:${updatedRow.reference_number.toUpperCase()}`)?.emit('track:updated', publicPayload);

  let notification = { sent: false, skipped: true };
  if (!sameStatus && notifyCustomer !== false) {
    const templateKey = kind === 'order'
      ? ORDER_STATUS_TEMPLATE_KEYS[status]
      : COMPLAINT_STATUS_TEMPLATE_KEYS[status];
    if (templateKey && templates) {
      const text = renderStatusNotificationText({
        templates,
        kind,
        row: updatedRow,
        branchName: updatedRow.branch_name,
        trackingUrl,
        templateKey,
      });
      notification = await dispatchWhatsAppNotification({
        db,
        waha,
        io,
        conversationId: updatedRow.whatsapp_conversation_id,
        customerPhone: updatedRow.customer_phone,
        customerName: updatedRow.customer_name,
        text,
        timeoutMs: 5000,
      });
    }
  }

  return {
    ok: true,
    httpStatus: 200,
    body: {
      ok: true,
      id: updatedRow.id,
      referenceNumber: updatedRow.reference_number,
      status: updatedRow.status,
      statusNote: updatedRow.status_note || null,
      history: publicPayload.history,
      allowedTransitions: transitions[updatedRow.status] || [],
      trackingUrl,
      notification,
    },
  };
}

export function registerTrackingNamespace(io, db) {
  const trackNs = io.of('/track');
  trackNs.use((socket, next) => {
    const authData = socket.handshake.auth || {};
    const queryData = socket.handshake.query || {};
    const reference = authData.reference || queryData.reference;
    // Engine.IO selalu mengisi query.t untuk cache-buster polling, jadi baca token hanya dari auth atau query.trackingToken.
    const token = authData.t ?? authData.token ?? queryData.trackingToken ?? '';
    const phoneLast4 = authData.phoneLast4 ?? queryData.phoneLast4 ?? '';
    const result = getPublicTrackingRecord(db, reference, { token, phoneLast4 });
    if (!result.ok) {
      return next(new Error(result.error || 'UNAUTHORIZED'));
    }
    socket.trackRef = result.row.reference_number.toUpperCase();
    socket.trackPayload = result.payload;
    next();
  });
  trackNs.on('connection', (socket) => {
    socket.join(`track:${socket.trackRef}`);
    socket.emit('track:updated', socket.trackPayload);
  });
  return trackNs;
}
