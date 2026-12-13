import { formatMenuList } from '../templates.js';

export function menu(bot, session, menus) {
  const daftar = formatMenuList(menus);
  if (!daftar) return bot.handoff(session, 'menu_kosong');
  session.botState = 'PILIH_MENU';
  session.failCount = 0;
  bot.save(session);
  return bot.out(bot.templates.render('menu', { daftar }), 'rules', 'tanya_menu');
}

export function sapaan(bot, session, settings = bot.settings()) {
  session.failCount = 0;
  bot.save(session);
  const jamBuka = settings?.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
  return bot.out(bot.templates.render('sapaan', { jam_buka: jamBuka }), 'rules', 'sapaan');
}

export function tanyaMenu(bot, session) {
  session.botState = 'PILIH_MENU';
  session.failCount = 0;
  bot.save(session);
  return bot.out(bot.templates.render('tanya_menu'), 'rules', 'pesan');
}

export function jam(bot, session, settings) {
  if (!settings.opening_hours) return bot.handoff(session, 'jam_belum_diatur');
  session.failCount = 0;
  bot.save(session);
  return bot.out(bot.templates.render('tanya_jam', { jam_buka: settings.opening_hours }), 'rules', 'tanya_jam');
}

export function lokasi(bot, session, settings, branches = []) {
  const branchLines = Array.isArray(branches) && branches.length
    ? branches.map((b) => `• ${b.name}${b.address ? `: ${b.address}` : ''}`).join('\n')
    : '';
  const alamat = settings.address || branchLines;
  if (!alamat) return bot.handoff(session, 'alamat_belum_diatur');
  session.failCount = 0;
  bot.save(session);
  return bot.out(bot.templates.render('tanya_lokasi', { alamat }), 'rules', 'tanya_lokasi');
}
