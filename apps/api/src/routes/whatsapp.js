import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { maskCustomerPhone } from '../services/tracking.js';

export const WA_FAILED_MESSAGE_TEXT = 'Server WAHA tidak bisa dihubungi. Coba kirim lagi.';

export const QUICK_REPLY_TEMPLATES = [
  {
    id: 'greeting',
    label: 'Halo Kak, terima kasih sudah menghu...',
    content: 'Halo Kak, terima kasih sudah menghubungi Sambal Joelid! 🌶️ Ada yang bisa kami bantu hari ini?',
  },
  {
    id: 'delivery_web',
    label: 'Untuk pesan antar, Kakak bisa pesan l...',
    content: 'Untuk pesan antar, Kakak bisa pesan langsung melalui website kami di https://sambal-joelid.vercel.app ya Kak 😊',
  },
  {
    id: 'apology_complaint',
    label: 'Mohon maaf atas ketidaknyamananny...',
    content: 'Mohon maaf atas ketidaknyamanannya ya, Kak 🙏 Keluhan Kakak sudah kami catat dan sedang kami tindak lanjuti.',
  },
  {
    id: 'thank_you',
    label: 'Terima kasih sudah memesan di Sambal...',
    content: 'Terima kasih sudah memesan di Sambal Joelid, Kak! Semoga suka dengan hidangannya dan ditunggu pesanan berikutnya ya 🌶️😊',
  },
  {
    id: 'order_ready',
    label: 'Pesanan Kakak sedang disiapkan di d...',
    content: 'Pesanan Kakak saat ini sedang kami siapkan di dapur ya Kak. Mohon ditunggu sebentar 🙏',
  },
];

function classifyConversation(row) {
  const isResolved = Boolean(row.is_resolved);
  if (isResolved) return 'RESOLVED';
  if (row.state === 'WAITING_ADMIN' || row.state === 'ADMIN_ACTIVE' || row.last_message_sender === 'CUSTOMER') {
    return 'NEEDS_REPLY';
  }
  return 'AI_ACTIVE';
}

function serializeConversationSummary(row, { includeRawPhone = false } = {}) {
  const maskedPhone = maskCustomerPhone(row.phone);
  const base = {
    id: row.id,
    customer_name: row.customer_name || null,
    display_name: row.customer_name || maskedPhone || 'Pelanggan',
    masked_phone: maskedPhone,
    phone_masked_label: 'Nomor disamarkan',
    state: row.state,
    is_resolved: Boolean(row.is_resolved),
    ui_status: classifyConversation(row),
    internal_notes: row.internal_notes || '',
    paused_until: row.paused_until || null,
    last_message_at: row.last_message_at || null,
    last_activity_at: row.last_activity_at || row.last_message_at || row.created_at,
    last_message_content: row.last_message_content || '',
    last_message_sender: row.last_message_sender || null,
    last_message_delivery_status: row.last_message_delivery_status || 'SENT',
    last_message_created_at: row.last_message_created_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (includeRawPhone) {
    base.phone = row.phone;
    base.chat_id = row.chat_id;
  }
  return base;
}

function listConversationsQuery(db, { state = '', q = '', limit = 200, offset = 0 } = {}) {
  const where = [];
  const params = { limit, offset };
  if (state) {
    where.push('c.state = @state');
    params.state = state;
  }
  if (q) {
    where.push('(LOWER(COALESCE(c.customer_name, \'\')) LIKE @q OR c.phone LIKE @q)');
    params.q = `%${String(q).trim().toLowerCase()}%`;
  }
  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const dataSql = `
    SELECT
      c.*,
      lm.content AS last_message_content,
      lm.sender_type AS last_message_sender,
      lm.delivery_status AS last_message_delivery_status,
      lm.created_at AS last_message_created_at
    FROM whatsapp_conversations c
    LEFT JOIN whatsapp_messages lm ON lm.id = (
      SELECT id FROM whatsapp_messages m
      WHERE m.conversation_id = c.id
      ORDER BY m.created_at DESC, m.id DESC
      LIMIT 1
    )
    ${whereClause}
    ORDER BY COALESCE(c.last_activity_at, c.last_message_at, c.created_at) DESC, c.id DESC
    LIMIT @limit OFFSET @offset
  `;
  const countSql = `SELECT COUNT(*) AS count FROM whatsapp_conversations c ${whereClause}`;
  return {
    rows: db.prepare(dataSql).all(params),
    total: db.prepare(countSql).get(params).count,
  };
}

export function createWhatsAppRouter({ db, waha, io, waPanelNs = null, env, panelGuard = null }) {
  const router = express.Router();
  const emitWhatsApp = (event, payload) => {
    io?.to?.('admins')?.emit(event, payload);
    waPanelNs?.emit(event, payload);
  };

  async function checkWahaHealth() {
    let timeout;
    try {
      const sessions = await Promise.race([
        waha.checkHealth(),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error('WAHA_TIMEOUT')), 4000);
        }),
      ]);
      const session = Array.isArray(sessions) ? sessions.find(item => item.name === env.wahaSession) : null;
      const working = session?.status === 'WORKING';
      return {
        connected: working,
        waha: working ? 'ONLINE' : 'OFFLINE',
        sessionName: env.wahaSession,
        sessionStatus: session?.status || 'MISSING',
        message: working
          ? ''
          : 'Server WAHA tidak bisa dihubungi. Cek apakah WAHA menyala dan WAHA_BASE_URL benar. Pesan baru tidak masuk dan balasan tidak terkirim sampai ini beres.',
      };
    } catch {
      return {
        connected: false,
        waha: 'OFFLINE',
        sessionName: env.wahaSession,
        sessionStatus: 'OFFLINE',
        message: 'Server WAHA tidak bisa dihubungi. Cek apakah WAHA menyala dan WAHA_BASE_URL benar. Pesan baru tidak masuk dan balasan tidak terkirim sampai ini beres.',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  function handleList({ includeRawPhone }) {
    return (req, res) => {
      const { state = '', q = '', page = '1' } = req.query;
      const pageSize = includeRawPhone ? 20 : 200;
      const pageNum = Math.max(1, Number(page) || 1);
      const offset = (pageNum - 1) * pageSize;
      const { rows, total } = listConversationsQuery(db, { state, q, limit: pageSize, offset });
      const data = rows.map(row => serializeConversationSummary(row, { includeRawPhone }));
      res.json({ data, total, page: pageNum });
    };
  }

  function handleDetail({ includeRawPhone }) {
    return (req, res) => {
      const conv = db.prepare(`
        SELECT
          c.*,
          lm.content AS last_message_content,
          lm.sender_type AS last_message_sender,
          lm.delivery_status AS last_message_delivery_status,
          lm.created_at AS last_message_created_at
        FROM whatsapp_conversations c
        LEFT JOIN whatsapp_messages lm ON lm.id = (
          SELECT id FROM whatsapp_messages m
          WHERE m.conversation_id = c.id
          ORDER BY m.created_at DESC, m.id DESC
          LIMIT 1
        )
        WHERE c.id = ?
      `).get(req.params.id);
      if (!conv) return res.sendStatus(404);
      const messages = db
        .prepare('SELECT id, conversation_id, waha_message_id, direction, sender_type, content, delivery_status, error_message, created_at FROM whatsapp_messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC')
        .all(conv.id);
      res.json({ ...serializeConversationSummary(conv, { includeRawPhone }), messages });
    };
  }

  function handleMessagesList(req, res) {
    const { limit = '50', offset = '0' } = req.query;
    const messages = db
      .prepare('SELECT id, conversation_id, waha_message_id, direction, sender_type, content, delivery_status, error_message, created_at FROM whatsapp_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?')
      .all(req.params.id, Math.min(Number(limit) || 50, 100), Number(offset) || 0);
    res.json(messages);
  }

  const sendMessageSchema = z.object({ content: z.string().trim().min(1).max(2000) });

  function handleSendMessage({ persistOnFailure = true }) {
    return async (req, res) => {
      const { content } = req.body;
      const conv = db.prepare('SELECT id, phone, chat_id FROM whatsapp_conversations WHERE id = ?').get(req.params.id);
      if (!conv) return res.sendStatus(404);

      const messageUid = `admin-${crypto.randomUUID()}`;
      try {
        await waha.sendMessage(conv.chat_id || conv.phone, content);

        const inserted = db.prepare(
          'INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, delivery_status, error_message, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, CURRENT_TIMESTAMP)'
        ).run(conv.id, messageUid, 'OUTBOUND', 'ADMIN', content, 'SENT');

        db.prepare("UPDATE whatsapp_conversations SET state='ADMIN_ACTIVE', paused_until=NULL, handoff=0, is_resolved=0, updated_at=CURRENT_TIMESTAMP WHERE id=?")
          .run(conv.id);

        const saved = db.prepare('SELECT id, conversation_id, waha_message_id, direction, sender_type, content, delivery_status, error_message, created_at FROM whatsapp_messages WHERE id = ?').get(inserted.lastInsertRowid);
        emitWhatsApp('whatsapp:message-received', { conversationId: conv.id, sender: 'ADMIN' });
        emitWhatsApp('whatsapp:conversation-updated', { conversationId: conv.id, state: 'ADMIN_ACTIVE', pausedUntil: null });
        res.status(201).json({ ok: true, deliveryStatus: 'SENT', state: 'ADMIN_ACTIVE', pausedUntil: null, message: saved });
      } catch (error) {
        console.error('[Admin Message Error]', error?.message || error);
        if (!persistOnFailure) {
          return res.status(500).json({ error: 'MESSAGE_SEND_FAILED', message: WA_FAILED_MESSAGE_TEXT });
        }
        const inserted = db.prepare(
          'INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, delivery_status, error_message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
        ).run(conv.id, messageUid, 'OUTBOUND', 'ADMIN', content, 'FAILED', WA_FAILED_MESSAGE_TEXT);

        db.prepare("UPDATE whatsapp_conversations SET state='ADMIN_ACTIVE', paused_until=NULL, handoff=0, is_resolved=0, updated_at=CURRENT_TIMESTAMP WHERE id=?")
          .run(conv.id);

        const saved = db.prepare('SELECT id, conversation_id, waha_message_id, direction, sender_type, content, delivery_status, error_message, created_at FROM whatsapp_messages WHERE id = ?').get(inserted.lastInsertRowid);
        emitWhatsApp('whatsapp:message-received', { conversationId: conv.id, sender: 'ADMIN', deliveryStatus: 'FAILED' });
        emitWhatsApp('whatsapp:conversation-updated', { conversationId: conv.id, state: 'ADMIN_ACTIVE', pausedUntil: null });
        res.status(200).json({
          ok: false,
          deliveryStatus: 'FAILED',
          errorMessage: WA_FAILED_MESSAGE_TEXT,
          state: 'ADMIN_ACTIVE',
          pausedUntil: null,
          message: saved,
        });
      }
    };
  }

  const stateSchema = z.object({ state: z.enum(['AI_ACTIVE', 'WAITING_ADMIN', 'ADMIN_ACTIVE']) });
  function handleUpdateState(req, res) {
    const { state } = req.body;
    let result;
    if (state === 'AI_ACTIVE') {
      result = db.prepare(
        "UPDATE whatsapp_conversations SET state='AI_ACTIVE', paused_until=NULL, bot_state='IDLE', draft_order_json=NULL, fail_count=0, handoff=0, updated_at=CURRENT_TIMESTAMP WHERE id=?"
      ).run(req.params.id);
    } else if (state === 'ADMIN_ACTIVE') {
      // Unlimited admin takeover ("Batas balas: Tanpa batas") until admin switches back to AI or resolves.
      result = db.prepare(
        "UPDATE whatsapp_conversations SET state='ADMIN_ACTIVE', paused_until=NULL, handoff=0, updated_at=CURRENT_TIMESTAMP WHERE id=?"
      ).run(req.params.id);
    } else {
      result = db.prepare(
        "UPDATE whatsapp_conversations SET state='WAITING_ADMIN', paused_until=NULL, handoff=1, updated_at=CURRENT_TIMESTAMP WHERE id=?"
      ).run(req.params.id);
    }
    if (!result.changes) return res.sendStatus(404);

    emitWhatsApp('whatsapp:conversation-updated', { conversationId: Number(req.params.id), state });
    res.sendStatus(204);
  }

  const resolveSchema = z.object({ resolved: z.boolean().default(true) });
  function handleResolve(req, res) {
    const resolved = Boolean(req.body.resolved);
    const result = resolved
      ? db.prepare(
          "UPDATE whatsapp_conversations SET is_resolved=1, state='AI_ACTIVE', paused_until=NULL, bot_state='IDLE', draft_order_json=NULL, fail_count=0, handoff=0, updated_at=CURRENT_TIMESTAMP WHERE id=?"
        ).run(req.params.id)
      : db.prepare(
          'UPDATE whatsapp_conversations SET is_resolved=0, updated_at=CURRENT_TIMESTAMP WHERE id=?'
        ).run(req.params.id);
    if (!result.changes) return res.sendStatus(404);

    emitWhatsApp('whatsapp:conversation-updated', { conversationId: Number(req.params.id), isResolved: resolved });
    res.json({ ok: true, isResolved: resolved });
  }

  const notesSchema = z.object({ internalNotes: z.string().max(2000) });
  function handleNotes(req, res) {
    const notes = String(req.body.internalNotes ?? '');
    const result = db.prepare(
      'UPDATE whatsapp_conversations SET internal_notes=?, updated_at=CURRENT_TIMESTAMP WHERE id=?'
    ).run(notes, req.params.id);
    if (!result.changes) return res.sendStatus(404);

    emitWhatsApp('whatsapp:conversation-updated', { conversationId: Number(req.params.id), internalNotes: notes });
    res.json({ ok: true, internalNotes: notes });
  }

  // Existing authenticated /admin/whatsapp/* routes (preserve backward compatibility).
  router.get('/admin/whatsapp/conversations', handleList({ includeRawPhone: true }));
  router.get('/admin/whatsapp/conversations/:id', handleDetail({ includeRawPhone: true }));
  router.get('/admin/whatsapp/conversations/:id/messages', handleMessagesList);
  router.post('/admin/whatsapp/conversations/:id/messages', validate(sendMessageSchema), handleSendMessage({ persistOnFailure: false }));
  router.patch('/admin/whatsapp/conversations/:id/state', validate(stateSchema), handleUpdateState);
  router.patch('/admin/whatsapp/conversations/:id/resolve', validate(resolveSchema), handleResolve);
  router.patch('/admin/whatsapp/conversations/:id/notes', validate(notesSchema), handleNotes);
  router.get('/admin/whatsapp/templates', (_req, res) => res.json({ data: QUICK_REPLY_TEMPLATES }));

  // Passwordless /panel/whatsapp/* routes protected by CORS/Origin Guard.
  if (panelGuard) {
    const panel = express.Router();
    panel.use(panelGuard);
    panel.get('/health', async (_req, res) => {
      res.json(await checkWahaHealth());
    });
    panel.get('/templates', (_req, res) => res.json({ data: QUICK_REPLY_TEMPLATES }));
    panel.get('/conversations', handleList({ includeRawPhone: false }));
    panel.get('/conversations/:id', handleDetail({ includeRawPhone: false }));
    panel.get('/conversations/:id/messages', handleMessagesList);
    panel.post('/conversations/:id/messages', validate(sendMessageSchema), handleSendMessage({ persistOnFailure: true }));
    panel.patch('/conversations/:id/state', validate(stateSchema), handleUpdateState);
    panel.patch('/conversations/:id/resolve', validate(resolveSchema), handleResolve);
    panel.patch('/conversations/:id/notes', validate(notesSchema), handleNotes);
    router.use('/panel/whatsapp', panel);
  }

  return router;
}
