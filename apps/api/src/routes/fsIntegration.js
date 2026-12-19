import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { fsIntegrationAuth } from '../middleware/auth.js';
import { normalizePhoneNumber } from '../webhook.js';
import { WA_FAILED_MESSAGE_TEXT } from './whatsapp.js';

const fsMessageInput = z.object({
  customerPhone: z.string().trim().regex(/^\+?[0-9\s-]{8,20}$/, 'Nomor WhatsApp tidak valid'),
  customerName: z.string().trim().max(120).optional(),
  message: z.string().trim().min(1).max(2000),
  mode: z.enum(['AI_ACTIVE', 'WAITING_ADMIN', 'ADMIN_ACTIVE']).optional(),
  internalNote: z.string().trim().max(2000).optional(),
});

export function createFsIntegrationRouter({ db, waha, io, waPanelNs = null, env }) {
  const router = express.Router();
  const emitWhatsApp = (event, payload) => {
    io?.to?.('admins')?.emit(event, payload);
    waPanelNs?.emit(event, payload);
  };

  router.use('/integrations/fs', fsIntegrationAuth({
    fsIntegrationId: env.fsIntegrationId,
    fsIntegrationKey: env.fsIntegrationKey,
  }));

  router.get('/integrations/fs/status', async (_req, res) => {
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
      res.json({
        ok: true,
        integrationId: env.fsIntegrationId,
        waha: working ? 'ONLINE' : 'OFFLINE',
        sessionStatus: session?.status || 'MISSING',
      });
    } catch {
      res.json({
        ok: true,
        integrationId: env.fsIntegrationId,
        waha: 'OFFLINE',
        sessionStatus: 'OFFLINE',
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  router.post('/integrations/fs/messages', validate(fsMessageInput), async (req, res) => {
    const { customerPhone, customerName, message, mode, internalNote } = req.body;
    const phone = normalizePhoneNumber(customerPhone);
    if (!phone) {
      return res.status(422).json({ error: 'INVALID_PHONE', message: 'Nomor WhatsApp tidak valid.' });
    }
    const defaultChatId = `${phone}@c.us`;

    let conv = db.prepare('SELECT id, chat_id, customer_name, internal_notes, state FROM whatsapp_conversations WHERE phone = ? OR chat_id = ?').get(phone, defaultChatId);
    if (!conv) {
      const initialState = mode || 'AI_ACTIVE';
      const insertConv = db.prepare(
        "INSERT INTO whatsapp_conversations(phone, chat_id, customer_name, state, is_resolved, internal_notes, last_message_at, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
      ).run(phone, defaultChatId, customerName || null, initialState, internalNote || '');
      conv = {
        id: Number(insertConv.lastInsertRowid),
        chat_id: defaultChatId,
        customer_name: customerName || null,
        internal_notes: internalNote || '',
        state: initialState,
      };
    } else {
      const nextName = customerName || conv.customer_name || null;
      const nextNotes = internalNote
        ? (conv.internal_notes ? `${conv.internal_notes}\n${internalNote}` : internalNote)
        : (conv.internal_notes || '');
      const nextState = mode || conv.state;
      db.prepare(
        'UPDATE whatsapp_conversations SET customer_name=?, internal_notes=?, state=?, paused_until=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?'
      ).run(nextName, nextNotes, nextState, conv.id);
      conv.state = nextState;
    }

    const messageUid = `fs-${crypto.randomUUID()}`;
    const targetChatId = conv.chat_id || defaultChatId;
    let deliveryStatus = 'SENT';
    let errorMessage = null;

    try {
      await waha.sendMessage(targetChatId, message);
    } catch (error) {
      console.error('[FS Integration WA Send Error]', error?.message || error);
      deliveryStatus = 'FAILED';
      errorMessage = WA_FAILED_MESSAGE_TEXT;
    }

    const inserted = db.prepare(
      'INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, delivery_status, error_message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
    ).run(conv.id, messageUid, 'OUTBOUND', 'ADMIN', message, deliveryStatus, errorMessage);

    emitWhatsApp('whatsapp:message-received', { conversationId: conv.id, sender: 'ADMIN', source: 'FS', deliveryStatus });
    emitWhatsApp('whatsapp:conversation-updated', { conversationId: conv.id, state: conv.state });

    res.status(201).json({
      ok: deliveryStatus === 'SENT',
      deliveryStatus,
      ...(errorMessage ? { errorMessage } : {}),
      conversationId: conv.id,
      messageId: Number(inserted.lastInsertRowid),
    });
  });

  return router;
}
