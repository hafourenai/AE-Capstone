import { formatTrackLinkSection } from '../services/tracking.js';

export function collectComplaint(bot, session, raw) {
  if (session.botState === 'KELUHAN_DESKRIPSI') {
    session.draft.kind = 'complaint';
    session.draft.description = raw;
    session.botState = 'KELUHAN_NAMA';
    session.failCount = 0;
    bot.save(session);
    return bot.out(bot.templates.render('tanya_nama_keluhan'), 'rules', 'keluhan');
  }

  if (session.botState === 'KELUHAN_NAMA') {
    session.draft.customerName = raw;
    session.botState = 'KONFIRMASI';
    session.failCount = 0;
    bot.save(session);
    return bot.out(bot.templates.render('keluhan_konfirmasi', {
      nama: session.draft.customerName,
      keluhan: session.draft.description,
    }), 'rules', 'keluhan');
  }
  return null;
}

export function submitComplaint(bot, session, phone) {
  const draft = session.draft;
  try {
    const customerName = draft.customerName || 'Pelanggan';
    const complaint = bot.bridge.createComplaint(session.conversationId, customerName, phone, draft.branchId || null, null, draft.description);
    bot.state.reset(session.conversationId);
    return bot.out(bot.templates.render('keluhan_sukses', {
      referensi: complaint.reference,
      nama: customerName,
      lacak_url: complaint.trackingUrl || '',
      lacak_section: formatTrackLinkSection(complaint.trackingUrl, bot.templates),
    }), 'rules', 'keluhan');
  } catch (error) {
    bot.logger.error?.(`[bot] Gagal simpan keluhan: ${error.message}`);
    return bot.handoff(session);
  }
}
