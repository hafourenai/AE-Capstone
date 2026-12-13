import { clearDraft } from '../state.js';

export function cancel(bot, session) {
  clearDraft(session.draft);
  session.botState = 'IDLE';
  session.failCount = 0;
  bot.save(session);
  return bot.out(bot.templates.render('batal'), 'rules', 'batal');
}

export function handoff(bot, session, templateKey = 'handoff') {
  bot.state.setHandoff(session.conversationId, session.draft);
  session.handoff = true;
  session.botState = 'HANDOFF';
  return bot.out(bot.templates.render(templateKey), 'fallback', 'bicara_admin', { handoff: true });
}

export function fail(bot, session) {
  // IDLE falls back to the greeting/main menu, not the failure prompt.
  if (session.botState === 'IDLE') {
    session.botState = 'MENU_UTAMA';
    session.failCount = 0;
    bot.save(session);
    const settings = bot.settings();
    const jamBuka = settings.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
    return bot.out(bot.templates.render('menu_utama', { jam_buka: jamBuka }), 'rules', 'sapaan');
  }

  const failCount = bot.state.incrementFail(session.conversationId, session);
  session.failCount = failCount;
  if (failCount >= 2) return bot.handoff(session);
  bot.save(session);
  return bot.out(bot.templates.render('tidak_paham'), 'fallback', null);
}
