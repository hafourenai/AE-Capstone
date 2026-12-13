import { normalizePhoneNumber } from '../webhook.js';
import { formatRupiah } from '../templates.js';
import {
  ensureTrackingToken,
  formatStatusNoteSection,
  formatTrackLinkSection,
  STATUS_LABELS,
} from '../services/tracking.js';

export function extractReferenceCode(raw) {
  const match = String(raw ?? '').toUpperCase().match(/\b((?:ORD|CMP)-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/);
  return match ? match[1] : null;
}

export function cekStatus(bot, session, conversationId, phone, rawRef = null) {
  const normalizedPhone = normalizePhoneNumber(phone);
  const rawPhone = String(phone || '').trim();
  const isOwner = (row) => {
    if (!row) return false;
    if (row.whatsapp_conversation_id && Number(row.whatsapp_conversation_id) === Number(conversationId)) return true;
    if (normalizedPhone && normalizePhoneNumber(row.customer_phone) === normalizedPhone) return true;
    if (rawPhone && String(row.customer_phone || '').trim() === rawPhone) return true;
    return false;
  };

  let targetKind = null;
  let record = null;

  if (rawRef) {
    if (rawRef.startsWith('ORD-')) {
      const row = bot.db.prepare(
        'SELECT o.*, b.name AS branch_name FROM customer_orders o LEFT JOIN branches b ON b.id = o.branch_id WHERE UPPER(o.reference_number) = ?'
      ).get(rawRef);
      if (isOwner(row)) { targetKind = 'order'; record = row; }
    } else if (rawRef.startsWith('CMP-')) {
      const row = bot.db.prepare(
        'SELECT c.*, b.name AS branch_name FROM customer_complaints c LEFT JOIN branches b ON b.id = c.branch_id WHERE UPPER(c.reference_number) = ?'
      ).get(rawRef);
      if (isOwner(row)) { targetKind = 'complaint'; record = row; }
    }
    session.botState = 'IDLE';
    session.failCount = 0;
    bot.save(session);
    if (!record) {
      return bot.out(bot.templates.render('status_tidak_ditemukan'), 'rules', 'cek_status');
    }
  } else {
    const orders = bot.db.prepare(
      'SELECT o.*, b.name AS branch_name FROM customer_orders o LEFT JOIN branches b ON b.id = o.branch_id ORDER BY o.created_at DESC, o.id DESC LIMIT 100'
    ).all().filter(isOwner);
    const complaints = bot.db.prepare(
      'SELECT c.*, b.name AS branch_name FROM customer_complaints c LEFT JOIN branches b ON b.id = c.branch_id ORDER BY c.created_at DESC, c.id DESC LIMIT 100'
    ).all().filter(isOwner);

    const latestOrder = orders[0] || null;
    const latestComplaint = complaints[0] || null;
    if (latestOrder && latestComplaint) {
      const orderTime = new Date(String(latestOrder.created_at).replace(' ', 'T') + 'Z').getTime() || 0;
      const complaintTime = new Date(String(latestComplaint.created_at).replace(' ', 'T') + 'Z').getTime() || 0;
      if (complaintTime > orderTime) { targetKind = 'complaint'; record = latestComplaint; }
      else { targetKind = 'order'; record = latestOrder; }
    } else if (latestOrder) {
      targetKind = 'order';
      record = latestOrder;
    } else if (latestComplaint) {
      targetKind = 'complaint';
      record = latestComplaint;
    }

    if (!record) {
      if (session.botState === 'CEK_STATUS') {
        session.botState = 'IDLE';
        session.failCount = 0;
        bot.save(session);
        return bot.out(bot.templates.render('status_tidak_ditemukan'), 'rules', 'cek_status');
      }
      session.botState = 'CEK_STATUS';
      session.failCount = 0;
      bot.save(session);
      return bot.out(bot.templates.render('tanya_referensi'), 'rules', 'cek_status');
    }
    session.botState = 'IDLE';
    session.failCount = 0;
    bot.save(session);
  }

  const table = targetKind === 'order' ? 'customer_orders' : 'customer_complaints';
  const token = ensureTrackingToken(bot.db, table, record.id, record.tracking_token);
  const trackingUrl = bot.bridge?.getTrackingUrl?.(record.reference_number, token) || '';
  const statusLabel = STATUS_LABELS[record.status] || record.status;

  if (targetKind === 'order') {
    return bot.out(bot.templates.render('status_pesanan_detail', {
      referensi: record.reference_number,
      status: statusLabel,
      cabang: record.branch_name || record.branch_id || '-',
      total: formatRupiah(record.total_amount).replace(/^Rp/, 'Rp '),
      catatan: record.status_note || '',
      catatan_section: formatStatusNoteSection(record.status_note, bot.templates),
      lacak_url: trackingUrl,
      lacak_section: formatTrackLinkSection(trackingUrl, bot.templates),
    }), 'rules', 'cek_status');
  }

  return bot.out(bot.templates.render('status_keluhan_detail', {
    referensi: record.reference_number,
    status: statusLabel,
    catatan: record.status_note || '',
    catatan_section: formatStatusNoteSection(record.status_note, bot.templates),
    lacak_url: trackingUrl,
    lacak_section: formatTrackLinkSection(trackingUrl, bot.templates),
  }), 'rules', 'cek_status');
}
