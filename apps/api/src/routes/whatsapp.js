import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { applyStatusUpdate, maskCustomerPhone } from '../services/tracking.js';
import { orderTransitions, complaintTransitions } from '../database.js';
import { DEFAULT_TEMPLATES } from '../templates.js';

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

function formatMaskedPhone(phone) {
  const raw = String(phone || '');
  if (raw.startsWith('lid:')) return 'ID WhatsApp';
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length >= 9) {
    return `${digits.slice(0, 5)}••••${digits.slice(-3)}`;
  }
  return maskCustomerPhone(raw);
}

function serializeConversationSummary(row, { includeRawPhone = false } = {}) {
  const maskedPhone = formatMaskedPhone(row.phone);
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

function listConversationsQuery(db, { state = '', q = '', limit = 200, offset = 0, requireMessages = false } = {}) {
  const where = [];
  const params = { limit, offset };
  if (requireMessages) {
    where.push('EXISTS (SELECT 1 FROM whatsapp_messages m WHERE m.conversation_id = c.id)');
  }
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

export function createWhatsAppRouter({ db, waha, io, waPanelNs = null, env, panelGuard = null, templates = null, trackNs = null, publicWebUrl = '' }) {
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
      const { rows, total } = listConversationsQuery(db, {
        state,
        q,
        limit: pageSize,
        offset,
        requireMessages: !includeRawPhone,
      });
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
      const orderRows = db.prepare(`
        SELECT o.id, o.reference_number, o.customer_name, o.branch_id, b.name AS branch_name, o.total_amount, o.status, o.notes, o.created_at
        FROM customer_orders o
        LEFT JOIN branches b ON b.id = o.branch_id
        WHERE o.whatsapp_conversation_id = ? OR o.customer_phone = ?
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT 10
      `).all(conv.id, conv.phone);
      const getItems = db.prepare('SELECT id, menu_name_snapshot, quantity, unit_price_snapshot, subtotal FROM customer_order_items WHERE order_id = ? ORDER BY id ASC');
      const orders = orderRows.map(o => ({ ...o, items: getItems.all(o.id) }));
      res.json({ ...serializeConversationSummary(conv, { includeRawPhone }), messages, orders });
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

  const quickReplyInput = z.object({
    label: z.string().trim().min(1).max(80).optional(),
    content: z.string().trim().min(1).max(2000),
  });

  const getQuickReplies = () => {
    const rows = db.prepare('SELECT id, label, content, sort_order FROM wa_quick_replies ORDER BY sort_order ASC, updated_at ASC').all();
    return rows.length ? rows : QUICK_REPLY_TEMPLATES;
  };

  // Existing authenticated /admin/whatsapp/* routes (preserve backward compatibility).
  router.get('/admin/whatsapp/conversations', handleList({ includeRawPhone: true }));
  router.get('/admin/whatsapp/conversations/:id', handleDetail({ includeRawPhone: true }));
  router.get('/admin/whatsapp/conversations/:id/messages', handleMessagesList);
  router.post('/admin/whatsapp/conversations/:id/messages', validate(sendMessageSchema), handleSendMessage({ persistOnFailure: false }));
  router.patch('/admin/whatsapp/conversations/:id/state', validate(stateSchema), handleUpdateState);
  router.patch('/admin/whatsapp/conversations/:id/resolve', validate(resolveSchema), handleResolve);
  router.patch('/admin/whatsapp/conversations/:id/notes', validate(notesSchema), handleNotes);
  router.get('/admin/whatsapp/templates', (_req, res) => res.json({ data: getQuickReplies() }));

  // Passwordless /panel/whatsapp/* routes protected by CORS/Origin Guard.
  if (panelGuard) {
    const panel = express.Router();
    panel.use(panelGuard);
    panel.get('/health', async (_req, res) => {
      res.json(await checkWahaHealth());
    });
    panel.get('/templates', (_req, res) => res.json({ data: getQuickReplies() }));
    panel.post('/templates', validate(quickReplyInput), (req, res) => {
      const id = `tpl-${crypto.randomUUID().slice(0, 8)}`;
      const content = req.body.content;
      const label = req.body.label || (content.length > 38 ? `${content.slice(0, 35)}...` : content);
      const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS maxOrder FROM wa_quick_replies').get().maxOrder;
      db.prepare('INSERT INTO wa_quick_replies(id, label, content, sort_order, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)')
        .run(id, label, content, maxOrder + 1);
      res.status(201).json({ data: getQuickReplies(), created: { id, label, content } });
    });
    panel.put('/templates/:id', validate(quickReplyInput), (req, res) => {
      const content = req.body.content;
      const label = req.body.label || (content.length > 38 ? `${content.slice(0, 35)}...` : content);
      const result = db.prepare('UPDATE wa_quick_replies SET label=?, content=?, updated_at=CURRENT_TIMESTAMP WHERE id=?')
        .run(label, content, req.params.id);
      if (!result.changes) return res.sendStatus(404);
      res.json({ data: getQuickReplies() });
    });
    panel.delete('/templates/:id', (req, res) => {
      const result = db.prepare('DELETE FROM wa_quick_replies WHERE id=?').run(req.params.id);
      if (!result.changes) return res.sendStatus(404);
      res.json({ data: getQuickReplies() });
    });
    panel.get('/branches', (_req, res) => {
      const data = db.prepare('SELECT id, name, address, is_open, active FROM branches ORDER BY active DESC, name ASC').all();
      res.json({ data });
    });
    panel.post('/branches', validate(z.object({
      name: z.string().trim().min(2).max(100),
      address: z.string().trim().max(300).optional().default(''),
      is_open: z.boolean().optional().default(true),
    })), (req, res) => {
      let id = String(req.body.name).toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '');
      if (!id) id = `cabang-${Date.now()}`;
      const baseId = id;
      let suffix = 1;
      while (db.prepare('SELECT 1 FROM branches WHERE id = ?').get(id)) id = `${baseId}-${suffix++}`;
      db.prepare('INSERT INTO branches(id, name, address, is_open, active) VALUES (?, ?, ?, ?, 1)')
        .run(id, req.body.name, req.body.address, req.body.is_open ? 1 : 0);
      const data = db.prepare('SELECT id, name, address, is_open, active FROM branches WHERE id = ?').get(id);
      res.status(201).json({ data });
    });
    panel.patch('/branches/:id', validate(z.object({
      name: z.string().trim().min(2).max(100).optional(),
      address: z.string().trim().max(300).optional(),
      is_open: z.boolean().optional(),
      active: z.boolean().optional(),
    }).refine((value) => Object.keys(value).length > 0)), (req, res) => {
      const current = db.prepare('SELECT id, name, address, is_open, active FROM branches WHERE id = ?').get(req.params.id);
      if (!current) return res.sendStatus(404);
      const updated = {
        name: req.body.name ?? current.name,
        address: req.body.address ?? current.address,
        is_open: req.body.is_open === undefined ? current.is_open : Number(req.body.is_open),
        active: req.body.active === undefined ? current.active : Number(req.body.active),
      };
      db.prepare('UPDATE branches SET name = ?, address = ?, is_open = ?, active = ? WHERE id = ?')
        .run(updated.name, updated.address, updated.is_open, updated.active, req.params.id);
      res.json({ data: { id: req.params.id, ...updated } });
    });
    panel.delete('/branches/:id', (req, res) => {
      const branch = db.prepare('SELECT id FROM branches WHERE id = ?').get(req.params.id);
      if (!branch) return res.sendStatus(404);
      const hasHistory = db.prepare('SELECT 1 FROM customer_orders WHERE branch_id = ? UNION ALL SELECT 1 FROM customer_complaints WHERE branch_id = ? LIMIT 1').get(req.params.id, req.params.id);
      if (hasHistory) {
        db.prepare('UPDATE branches SET active = 0 WHERE id = ?').run(req.params.id);
        return res.json({ ok: true, archived: true });
      }
      db.prepare('DELETE FROM branches WHERE id = ?').run(req.params.id);
      res.json({ ok: true, deleted: true });
    });
    panel.get('/bot-templates', (_req, res) => {
      const rows = db.prepare('SELECT key, content, updated_at FROM message_templates ORDER BY key ASC').all();
      res.json({ data: rows });
    });
    panel.put('/bot-templates/:key', validate(z.object({ content: z.string().trim().min(1).max(2000) })), (req, res) => {
      const key = String(req.params.key);
      if (!Object.hasOwn(DEFAULT_TEMPLATES, key)) return res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
      db.prepare('DELETE FROM deleted_message_templates WHERE key = ?').run(key);
      db.prepare('INSERT INTO message_templates(key, content, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET content=excluded.content, updated_at=CURRENT_TIMESTAMP')
        .run(key, req.body.content);
      res.json({ key, content: req.body.content });
    });
    panel.delete('/bot-templates/:key', (req, res) => {
      const key = String(req.params.key);
      if (!Object.hasOwn(DEFAULT_TEMPLATES, key)) return res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
      db.transaction(() => {
        db.prepare('DELETE FROM message_templates WHERE key = ?').run(key);
        db.prepare('INSERT INTO deleted_message_templates(key) VALUES (?) ON CONFLICT(key) DO UPDATE SET deleted_at=CURRENT_TIMESTAMP').run(key);
      })();
      const data = db.prepare('SELECT key, content, updated_at FROM message_templates ORDER BY key ASC').all();
      res.json({ data });
    });
    panel.get('/orders', (req, res) => {
      const period = String(req.query.period || 'all').toLowerCase();
      const where = ["o.source = 'WHATSAPP'"];
      if (period === 'today') {
        where.push("date(datetime(o.created_at, '+7 hours')) = date(datetime('now', '+7 hours'))");
      } else if (period === '7d') {
        where.push("datetime(o.created_at) >= datetime('now', '-7 days')");
      } else if (period === '30d') {
        where.push("datetime(o.created_at) >= datetime('now', '-30 days')");
      }
      const orderRows = db.prepare(`
        SELECT o.id, o.reference_number, o.customer_name, o.customer_phone, o.branch_id, b.name AS branch_name,
               o.notes, o.total_amount, o.status, o.source, o.whatsapp_conversation_id, o.created_at, o.updated_at
        FROM customer_orders o
        LEFT JOIN branches b ON b.id = o.branch_id
        WHERE ${where.join(' AND ')}
        ORDER BY o.created_at DESC, o.id DESC
        LIMIT 100
      `).all();
      const getItems = db.prepare('SELECT id, menu_name_snapshot, quantity, unit_price_snapshot, subtotal FROM customer_order_items WHERE order_id = ? ORDER BY id ASC');
      const data = orderRows.map(o => ({
        id: o.id,
        reference_number: o.reference_number,
        customer_name: o.customer_name,
        masked_phone: formatMaskedPhone(o.customer_phone),
        branch_id: o.branch_id,
        branch_name: o.branch_name || o.branch_id,
        notes: o.notes || '',
        total_amount: o.total_amount,
        status: o.status,
        allowedTransitions: orderTransitions[o.status] || [],
        whatsapp_conversation_id: o.whatsapp_conversation_id || null,
        created_at: o.created_at,
        items: getItems.all(o.id),
      }));
      res.json({ data });
    });
    panel.patch('/orders/:id/status', validate(z.object({
      status: z.enum(['NEW', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'CANCELLED']),
      note: z.string().trim().max(500).optional().nullable(),
      notifyCustomer: z.boolean().optional().default(true),
    })), async (req, res) => {
      try {
        const result = await applyStatusUpdate({
          db,
          waha,
          io,
          trackNs,
          templates,
          publicWebUrl: publicWebUrl || env.publicWebUrl,
          kind: 'order',
          table: 'customer_orders',
          transitions: orderTransitions,
          event: 'order:updated',
          id: req.params.id,
          status: req.body.status,
          note: req.body.note,
          notifyCustomer: req.body.notifyCustomer,
        });
        if (!result.body) return res.sendStatus(result.httpStatus);
        res.status(result.httpStatus).json(result.body);
      } catch (error) {
        console.error('[Panel Order Status Error]', error);
        res.status(500).json({ error: 'STATUS_UPDATE_FAILED', message: 'Gagal memperbarui status pesanan.' });
      }
    });
    panel.get('/complaints', (req, res) => {
      const period = String(req.query.period || 'all').toLowerCase();
      const where = ["c.source = 'WHATSAPP'"];
      if (period === 'today') where.push("date(datetime(c.created_at, '+7 hours')) = date(datetime('now', '+7 hours'))");
      else if (period === '7d') where.push("datetime(c.created_at) >= datetime('now', '-7 days')");
      else if (period === '30d') where.push("datetime(c.created_at) >= datetime('now', '-30 days')");
      const data = db.prepare(`
        SELECT c.id, c.reference_number, c.customer_name, c.customer_phone, c.branch_id, b.name AS branch_name,
               c.category, c.description, c.status, c.admin_notes, c.whatsapp_conversation_id, c.created_at
        FROM customer_complaints c LEFT JOIN branches b ON b.id = c.branch_id
        WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC, c.id DESC LIMIT 100
      `).all().map((item) => ({
        ...item,
        masked_phone: formatMaskedPhone(item.customer_phone),
        allowedTransitions: complaintTransitions[item.status] || [],
      }));
      res.json({ data });
    });
    panel.patch('/complaints/:id/status', validate(z.object({
      status: z.enum(['NEW', 'IN_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
      note: z.string().trim().max(500).optional().nullable(),
      notifyCustomer: z.boolean().optional().default(true),
    })), async (req, res) => {
      try {
        const result = await applyStatusUpdate({
          db, waha, io, trackNs, templates,
          publicWebUrl: publicWebUrl || env.publicWebUrl,
          kind: 'complaint', table: 'customer_complaints', transitions: complaintTransitions,
          event: 'complaint:updated', id: req.params.id, status: req.body.status,
          note: req.body.note, notifyCustomer: req.body.notifyCustomer,
        });
        if (!result.body) return res.sendStatus(result.httpStatus);
        res.status(result.httpStatus).json(result.body);
      } catch (error) {
        console.error('[Panel Complaint Status Error]', error);
        res.status(500).json({ error: 'STATUS_UPDATE_FAILED', message: 'Gagal memperbarui status keluhan.' });
      }
    });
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
