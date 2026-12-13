import { formatRupiah } from '../templates.js';
import { formatTrackLinkSection } from '../services/tracking.js';
import { submitComplaint } from './complaints.js';

// KONFIRMASI is shared by order and complaint flows.
export function confirm(bot, session, phone, menus) {
  const draft = session.draft;

  if (draft.kind === 'complaint') return submitComplaint(bot, session, phone);

  try {
    const order = bot.bridge.createOrderFromConfirmation(
      session.conversationId,
      draft.customerName,
      phone,
      draft.branchId,
      draft.items.map((item) => ({ menuId: item.menuId, quantity: item.qty })),
      draft.notes,
    );
    bot.state.reset(session.conversationId);
    return bot.out(bot.templates.render('sukses', {
      referensi: order.reference,
      total: formatRupiah(order.totalAmount).replace(/^Rp/, 'Rp '),
      nama: draft.customerName,
      lacak_url: order.trackingUrl || '',
      lacak_section: formatTrackLinkSection(order.trackingUrl, bot.templates),
    }), 'rules', 'pesan', { order });
  } catch (error) {
    if (error.message === 'BRANCH_CLOSED') {
      const branchName = error.branchName || 'Cabang yang dipilih';
      return bot.out(bot.templates.render('cabang_tutup_konfirmasi', { cabang: branchName }), 'rules', 'pesan');
    }
    bot.logger.error?.(`[bot] Gagal simpan pesanan: ${error.message}`);
    if (/MENU_NOT_FOUND|INSUFFICIENT_STOCK|INVALID_QUANTITY/.test(error.message)) {
      session.botState = 'PILIH_MENU';
      draft.kind = 'order';
      bot.save(session);
      return bot.out(bot.templates.render('stok_habis'), 'rules', 'pesan');
    }
    return bot.handoff(session);
  }
}
