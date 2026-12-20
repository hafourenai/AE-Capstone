import express from 'express';
import { IncomingPipeline, verifyWebhookSignature } from '../webhook.js';
import { normalize } from '../normalize.js';

export function createIntegrationsRouter({ waha, env, messagePipeline, llm, llmHealthCheckedAt, lastWebhookAt, refreshLLMHealth }) {
  const router = express.Router();

  router.post('/integrations/waha/webhook', (req, res) => {
    try {
      const signature = req.headers['x-webhook-hmac'];
      if (req.headers['x-webhook-hmac-algorithm'] !== 'sha512' || !verifyWebhookSignature(req.rawBody, signature, env.wahaWebhookSecret)) {
        return res.status(401).json({ error: 'INVALID_SIGNATURE' });
      }

      const wahaMessage = req.body;
      lastWebhookAt.value = new Date().toISOString();

      messagePipeline.ingest(wahaMessage, env.wahaSession);

      res.status(200).json({ ok: true });
    } catch (error) {
      console.error('[Webhook Error]', error);
      res.status(500).json({ error: 'WEBHOOK_PROCESSING_ERROR' });
    }
  });

  router.get('/admin/integrations/health', async (_req, res) => {
    const latestInbound = res.locals.db.prepare("SELECT MAX(created_at) AS value FROM whatsapp_messages WHERE direction='INBOUND'").get().value;
    const webhookSeenAt = lastWebhookAt.value || latestInbound;
    const seenTimestamp = webhookSeenAt ? Date.parse(String(webhookSeenAt).includes('T')
      ? webhookSeenAt : `${String(webhookSeenAt).replace(' ', 'T')}Z`) : NaN;
    const webhookAgeSeconds = Number.isFinite(seenTimestamp) ? Math.max(0, Math.floor((Date.now() - seenTimestamp) / 1000)) : null;
    const llmStatus = llm.healthy === true ? 'ONLINE' : llm.healthy === false ? 'OFFLINE' : 'UNKNOWN';
    const base = {
      webhook: webhookAgeSeconds === null ? 'UNKNOWN' : webhookAgeSeconds <= 300 ? 'RECEIVING' : 'IDLE',
      lastWebhookAt: webhookSeenAt,
      webhookAgeSeconds,
      llm: llmStatus,
      llmCheckedAt: llmHealthCheckedAt.value,
      degraded: llm.healthy === false,
    };
    let timeout;
    try {
      const sessions = await Promise.race([
        waha.checkHealth(),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('WAHA_TIMEOUT')), 4000); }),
      ]);
      const session = Array.isArray(sessions) ? sessions.find(item => item.name === env.wahaSession) : null;
      const working = session?.status === 'WORKING';
      res.status(working ? 200 : 503).json({
        ...base, waha: working ? 'ONLINE' : 'OFFLINE', degraded: base.degraded || !working,
        sessions: Array.isArray(sessions) ? sessions.length : 0,
        sessionName: env.wahaSession, sessionStatus: session?.status || 'MISSING',
        ...(!working ? { message: `Sesi WhatsApp ${env.wahaSession} belum aktif (${session?.status || 'MISSING'}). Periksa sesi dan QR di WAHA.` } : {}),
      });
    } catch (error) {
      res.status(503).json({ ...base, waha: 'OFFLINE', degraded: true, message: 'Integrasi WhatsApp sedang bermasalah. Periksa WAHA dan konfigurasi webhook.' });
    } finally {
      clearTimeout(timeout);
    }
  });

  router.post('/admin/integrations/llm-check', async (_req, res) => {
    await refreshLLMHealth();
    res.json({ llm: llm.healthy ? 'ONLINE' : 'OFFLINE', checkedAt: llmHealthCheckedAt.value });
  });

  return router;
}

export function createMessagePipeline({ db, waha, io, waPanelNs = null, bot, stateStore, templates, messageLogger, env, messageRateBuckets }) {
  const emitWhatsApp = (event, payload) => {
    io?.to?.('admins')?.emit(event, payload);
    waPanelNs?.emit(event, payload);
  };

  function isRateLimited(phoneNumber) {
    const now = Date.now();
    const recent = (messageRateBuckets.get(phoneNumber) || []).filter(timestamp => now - timestamp < env.whatsappRateWindowMs);
    recent.push(now);
    messageRateBuckets.set(phoneNumber, recent);
    return recent.length > env.whatsappRateMax;
  }

  function upsertConversation(phone, chatId, pushName = '') {
    const cleanName = String(pushName || '').trim();
    const byChatId = chatId
      ? db.prepare('SELECT id, phone, chat_id, customer_name, last_message_at FROM whatsapp_conversations WHERE chat_id = ?').get(chatId)
      : null;
    const byPhone = phone
      ? db.prepare('SELECT id, phone, chat_id, customer_name, last_message_at FROM whatsapp_conversations WHERE phone = ?').get(phone)
      : null;

    if (byChatId && byPhone && byChatId.id !== byPhone.id) {
      // Merge duplicate conversation rows for the same customer into byPhone (real phone row).
      db.transaction(() => {
        db.prepare('UPDATE whatsapp_messages SET conversation_id = ? WHERE conversation_id = ?').run(byPhone.id, byChatId.id);
        db.prepare('UPDATE whatsapp_pending_actions SET conversation_id = ? WHERE conversation_id = ?').run(byPhone.id, byChatId.id);
        db.prepare('DELETE FROM whatsapp_cart WHERE conversation_id = ?').run(byChatId.id);
        db.prepare('DELETE FROM whatsapp_conversations WHERE id = ?').run(byChatId.id);
        db.prepare('UPDATE whatsapp_conversations SET chat_id = ?, customer_name = COALESCE(NULLIF(customer_name, \'\'), ?) WHERE id = ?')
          .run(chatId, cleanName || byChatId.customer_name || null, byPhone.id);
      })();
      return { id: byPhone.id, previousLastMessageAt: byPhone.last_message_at || byChatId.last_message_at };
    }

    const conv = byChatId || byPhone;
    if (!conv) {
      const result = db.prepare('INSERT INTO whatsapp_conversations(phone, chat_id, customer_name, state, is_resolved, created_at, updated_at) VALUES (?, ?, ?, ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)').run(phone, chatId, cleanName || null, 'AI_ACTIVE');
      return { id: Number(result.lastInsertRowid), previousLastMessageAt: null };
    }
    const nextPhone = phone && !phone.startsWith('lid:') ? phone : conv.phone;
    const nextChatId = chatId || conv.chat_id;
    const nextName = conv.customer_name || cleanName || null;
    db.prepare('UPDATE whatsapp_conversations SET chat_id = ?, phone = ?, customer_name = ? WHERE id = ?').run(nextChatId, nextPhone, nextName, conv.id);
    return { id: conv.id, previousLastMessageAt: conv.last_message_at };
  }

  function saveInbound(conversationId, messageId, content) {
    db.prepare('INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, delivery_status, created_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)')
      .run(conversationId, messageId, 'INBOUND', 'CUSTOMER', content, 'SENT');
    db.prepare('UPDATE whatsapp_conversations SET last_message_at = CURRENT_TIMESTAMP, is_resolved = 0 WHERE id = ?').run(conversationId);
    emitWhatsApp('whatsapp:message-received', { conversationId, sender: 'CUSTOMER' });
  }

  async function markHandoff(conversationId, chatId, text) {
    const crypto = await import('node:crypto');
    db.prepare("UPDATE whatsapp_conversations SET state='WAITING_ADMIN', paused_until=NULL, handoff=1, bot_state='HANDOFF', is_resolved=0, updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .run(conversationId);
    emitWhatsApp('whatsapp:conversation-updated', { conversationId, state: 'WAITING_ADMIN' });
    await waha.sendMessage(chatId, text);
    db.prepare('INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, delivery_status, created_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)')
      .run(conversationId, `outbound-${crypto.randomUUID()}`, 'OUTBOUND', 'AI', text, 'SENT');
    emitWhatsApp('whatsapp:message-received', { conversationId, sender: 'AI' });
  }

  async function sendStored(conversationId, chatId, text) {
    if (!text) return;
    const crypto = await import('node:crypto');
    const min = Math.max(0, Math.min(env.replyDelayMinMs, env.replyDelayMaxMs));
    const max = Math.max(min, env.replyDelayMaxMs);
    const delay = min + Math.floor(Math.random() * (max - min + 1));
    await waha.startTyping(chatId).catch(() => {});
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await waha.sendMessage(chatId, text);
    } finally {
      await waha.stopTyping(chatId).catch(() => {});
    }
    db.prepare('INSERT INTO whatsapp_messages(conversation_id, waha_message_id, direction, sender_type, content, delivery_status, created_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)')
      .run(conversationId, `outbound-${crypto.randomUUID()}`, 'OUTBOUND', 'AI', text, 'SENT');
    emitWhatsApp('whatsapp:message-received', { conversationId, sender: 'AI' });
  }

  return new IncomingPipeline({
    db,
    delayMs: env.whatsappDebounceMs,
    processBatch: async ({ phone, chatId, pushName, raw: incomingRaw, messageIds }) => {
      const raw = String(incomingRaw ?? '').toLowerCase();
      const { id: conversationId, previousLastMessageAt } = upsertConversation(phone, chatId, pushName);
      saveInbound(conversationId, messageIds[0], raw);
      const startedAt = Date.now();
      const norm = normalize(raw);

      if (isRateLimited(phone)) {
        console.warn(`[WAHA] Rate limit tercapai untuk nomor berakhiran ${phone.slice(-4)}`);
        await sendStored(conversationId, chatId, templates.render('rate_limit')).catch(() => {});
        return;
      }

      let result = null;
      try {
        result = await bot.handle({ conversationId, phone, raw, norm, previousLastMessageAt });
      } catch (error) {
        console.error('[Bot] Kesalahan tak terduga:', error.message);
        stateStore.setHandoff(conversationId);
        await sendStored(conversationId, chatId, templates.render('timeout')).catch(() => {});
        messageLogger.fail({ conversationId, phone, raw, norm, reason: 'ERROR', layer: 'error' });
        return;
      }
      messageLogger.log({
        conversationId,
        phone,
        raw,
        norm,
        layer: result?.layer ?? 'fallback',
        intent: result?.intent ?? null,
        result: result ? (result.handoff ? 'handoff' : 'reply') : 'skip',
        processMs: Date.now() - startedAt,
      });
      if (result && (result.layer === 'fallback' || result.handoff)) {
        messageLogger.fail({
          conversationId,
          phone,
          raw,
          norm,
          reason: result.handoff ? 'handoff' : 'tidak_paham',
          layer: result.layer,
        });
      }
      if (result?.handoff) {
        const { state } = db.prepare('SELECT state FROM whatsapp_conversations WHERE id = ?').get(conversationId);
        emitWhatsApp('whatsapp:conversation-updated', { conversationId, state });
      }
      if (result?.reply) await sendStored(conversationId, chatId, result.reply);
    },
    onUnsupported: async ({ phone, chatId, pushName, mediaType, messageId, raw }) => {
      const { id: conversationId } = upsertConversation(phone, chatId, pushName);
      const content = raw || `[${mediaType || 'media'}]`;
      saveInbound(conversationId, messageId, content);
      messageLogger.log({ conversationId, phone, raw: content, norm: normalize(raw), layer: 'fallback', result: 'handoff' });
      messageLogger.fail({ conversationId, phone, raw: content, norm: normalize(raw), reason: 'media', layer: 'fallback' });
      await markHandoff(conversationId, chatId, templates.render('media'));
    },
  });
}
