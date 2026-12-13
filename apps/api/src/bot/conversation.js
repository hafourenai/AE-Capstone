import { isBareNumber } from '../normalize.js';
import { emptyDraft, SESSION_RESET_MINUTES } from '../state.js';

export function resetInactiveSession(bot, session, conversationId, previousLastMessageAt, settings) {
  if (previousLastMessageAt) {
    const prevDate = new Date(
      String(previousLastMessageAt).includes('T')
        ? previousLastMessageAt
        : `${String(previousLastMessageAt).replace(' ', 'T')}Z`
    );
    const gapMs = Date.now() - prevDate.getTime();
    if (!Number.isNaN(prevDate.getTime()) && gapMs >= SESSION_RESET_MINUTES * 60_000) {
      session.botState = 'MENU_UTAMA';
      session.draft = emptyDraft();
      session.failCount = 0;
      session.handoff = false;
      bot.state.save(conversationId, session);
      const jamBuka = settings.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
      return bot.out(bot.templates.render('menu_utama', { jam_buka: jamBuka }), 'rules', 'sapaan');
    }
  }
  return null;
}

export function handleEntry(bot, session, norm, rule, settings, menus, conversationId, phone, rawRef) {
  if (session.botState === 'IDLE') {
    if (norm === '1') {
      session.botState = 'PILIH_MENU';
      session.failCount = 0;
      bot.save(session);
      return bot.out(bot.templates.render('tanya_menu'), 'rules', 'pesan');
    }
    if (norm === '2') {
      session.draft.kind = 'complaint';
      session.botState = 'KELUHAN_DESKRIPSI';
      session.failCount = 0;
      bot.save(session);
      return bot.out(bot.templates.render('tanya_keluhan'), 'rules', 'keluhan');
    }
    if (norm === '3') {
      return bot.handoff(session);
    }
    if (norm === '4') {
      session.botState = 'CEK_STATUS';
      session.failCount = 0;
      bot.save(session);
      return bot.out(bot.templates.render('tanya_referensi'), 'rules', 'cek_status');
    }
    if (rule?.type === 'sapaan') {
      session.botState = 'MENU_UTAMA';
      session.failCount = 0;
      bot.save(session);
      const jamBuka = settings.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
      return bot.out(bot.templates.render('menu_utama', { jam_buka: jamBuka }), 'rules', 'menu_utama');
    }
  }

  if (session.botState === 'MENU_UTAMA') {
    if (norm === '1') {
      session.botState = 'PILIH_MENU';
      session.failCount = 0;
      bot.save(session);
      return bot.out(bot.templates.render('tanya_menu'), 'rules', 'pesan');
    }
    if (norm === '2') {
      session.draft.kind = 'complaint';
      session.botState = 'KELUHAN_DESKRIPSI';
      session.failCount = 0;
      bot.save(session);
      return bot.out(bot.templates.render('tanya_keluhan'), 'rules', 'keluhan');
    }
    if (norm === '3') {
      return bot.handoff(session);
    }
    if (norm === '4') {
      session.botState = 'CEK_STATUS';
      session.failCount = 0;
      bot.save(session);
      return bot.out(bot.templates.render('tanya_referensi'), 'rules', 'cek_status');
    }
    if (rule?.type === 'menu') return bot.menu(session, menus);
    if (rule?.type === 'mau_pesan') return bot.tanyaMenu(session);
    if (rule?.type === 'sapaan') return bot.sapaan(session, settings);
    if (rule?.type === 'cek_status') return bot.cekStatus(session, conversationId, phone, rawRef);

    if (isBareNumber(norm)) {
      return bot.out(bot.templates.render('pilihan_tidak_valid'), 'rules', 'menu_utama');
    }

    // Non-numeric input continues through menu matching in the same turn.
    session.botState = 'PILIH_MENU';
  }
  return null;
}
