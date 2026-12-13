import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';

export function createWhatsAppRouter({ db, waha, io, env }) {
  const router = express.Router();

  const pauseUntil = () => new Date(Date.now() + env.adminPauseSeconds * 1000).toISOString().replace('T', ' ').slice(0, 19);

  router.get('/admin/whatsapp/conversations', (req, res) => {
    const { state = '', page = '1' } = req.query;
    const offset = (Math.max(1, Number(page)) - 1) * 20;
    let query = 'SELECT * FROM whatsapp_conversations';
    let params = { limit: 20, offset };

    if (state) {
      query += ' WHERE state = @state';
      params.state = state;
    }

    query += ' ORDER BY last_activity_at DESC, id DESC LIMIT @limit OFFSET @offset';
    const data = db.prepare(query).all(params);
    const total = db.prepare('SELECT COUNT(*) as count FROM whatsapp_conversations' + (state ? ' WHERE state = @state' : '')).get(params).count;

    res.json({ data, total, page: Number(page) });
  });

  router.get('/admin/whatsapp/conversations/:id', (req, res) => {
    const conv = db.prepare('SELECT * FROM whatsapp_conversations WHERE id = ?').get(req.params.id);
    if (!conv) return res.sendStatus(404);

    const messages = db.prepare('SELECT * FROM whatsapp_messages WHERE conversation_id = ? ORDER BY created_at ASC').all(conv.id);
    res.json({ ...conv, messages });
  });

  router.get('/admin/whatsapp/conversations/:id/messages', (req, res) => {
    const { limit = '50', offset = '0' } = req.query;
    const messages = db.prepare('SELECT * FROM whatsapp_messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?').all(req.params.id, Math.min(Number(limit), 100), Number(offset));
    res.json(messages);
  });

  router.post('/admin/whatsapp/conversations/:id/messages', validate(z.object({ content: z.string().trim().min(1).max(2000) })), async (req, res) => {
    try {
      const { content } = req.body;
      const conv = db.prepare('SELECT phone, chat_id FROM whatsapp_conversations WHERE id = ?').get(req.params.id);
      if (!conv) return res.sendStatus(404);

      await waha.sendMessage(conv.chat_id || conv.phone, content);

      db.prepare('INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, created_at) VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)').run(req.params.id, `admin-${crypto.randomUUID()}`, 'OUTBOUND', 'ADMIN', content);
      const pausedUntil = pauseUntil();
      db.prepare("UPDATE whatsapp_conversations SET state='ADMIN_ACTIVE', paused_until=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(pausedUntil, req.params.id);

      io.to('admins').emit('whatsapp:message-received', { conversationId: req.params.id, sender: 'ADMIN' });
      io.to('admins').emit('whatsapp:conversation-updated', { conversationId: req.params.id, state: 'ADMIN_ACTIVE', pausedUntil });
      res.status(201).json({ ok: true, state: 'ADMIN_ACTIVE', pausedUntil });
    } catch (error) {
      console.error('[Admin Message Error]', error);
      res.status(500).json({ error: 'MESSAGE_SEND_FAILED' });
    }
  });

  router.patch('/admin/whatsapp/conversations/:id/state', validate(z.object({ state: z.enum(['AI_ACTIVE', 'WAITING_ADMIN', 'ADMIN_ACTIVE']) })), (req, res) => {
    const { state } = req.body;
    const pausedUntil = state === 'AI_ACTIVE' ? null : pauseUntil();
    let result;
    if (state === 'AI_ACTIVE') {
      result = db.prepare("UPDATE whatsapp_conversations SET state=?, paused_until=NULL, bot_state='IDLE', draft_order_json=NULL, fail_count=0, handoff=0, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(state, req.params.id);
    } else {
      result = db.prepare('UPDATE whatsapp_conversations SET state=?, paused_until=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(state, pausedUntil, req.params.id);
    }
    if (!result.changes) return res.sendStatus(404);

    io.to('admins').emit('whatsapp:conversation-updated', { conversationId: req.params.id, state });
    res.sendStatus(204);
  });

  return router;
}
