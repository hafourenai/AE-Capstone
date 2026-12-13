import { normalize } from '../normalize.js';
import { resolveBranch } from '../services/cartManager.js';
import { clearDraft } from '../state.js';
import { formatRupiah } from '../templates.js';

const NAME_BLOCKLIST = new Set([
  'nama', 'saya', 'aku', 'kak', 'kakak', 'bapak', 'ibu', 'pak', 'bu', 'mas', 'mba',
  'admin', 'ya', 'tidak', 'batal', 'pesan', 'order', 'menu',
  'timur', 'utara', 'selatan', 'tengah', 'pesanan', 'makanan',
]);

export function applyBranchSelection(bot, session, branch, branches, menus) {
  const draft = session.draft;
  session.failCount = 0;
  if (branch.is_open === 0) {
    const openBranches = branches.filter(b => b.is_open === 1);
    if (openBranches.length > 0) {
      const daftarBuka = openBranches.map(b => `• ${b.name}`).join('\n');
      return bot.out(bot.templates.render('cabang_tutup_pilihan', { cabang: branch.name, daftar: daftarBuka }), 'rules', 'pesan');
    }
    return bot.out(bot.templates.render('semua_cabang_tutup'), 'rules', 'pesan');
  }
  draft.branchId = branch.id;
  if (!draft.items.length) {
    session.botState = 'PILIH_MENU';
    bot.save(session);
    return bot.out(bot.templates.render('tanya_menu'), 'rules', 'pesan');
  }
  if (!draft.customerName) {
    session.botState = 'ALAMAT_ATAU_AMBIL';
    bot.save(session);
    return bot.out(bot.templates.render('tanya_nama'), 'rules', 'pesan');
  }
  return bot.summary(session, menus, branches);
}

export function collectBranchOrName(bot, session, norm, raw, branches, menus) {
  const draft = session.draft;
  session.failCount = 0;

  if (!draft.branchId) {
    const branch = resolveBranch(norm, branches) || resolveBranch(String(raw ?? '').toLowerCase(), branches);
    if (branch) {
      return bot.applyBranchSelection(session, branch, branches, menus);
    }
    session.botState = 'ALAMAT_ATAU_AMBIL';
    bot.save(session);
    const daftar = branches.map((branchItem) => `• ${branchItem.name}${branchItem.address ? ` (${branchItem.address})` : ''}${branchItem.is_open === 0 ? ' (Tutup)' : ''}`).join('\n');
    return bot.out(bot.templates.render('tanya_cabang', { daftar }), 'rules', 'pesan');
  }

  if (!draft.customerName) {
    const name = bot.parseName(raw, norm, branches);
    if (name) {
      draft.customerName = name;
      return bot.summary(session, menus, branches);
    }
    session.botState = 'ALAMAT_ATAU_AMBIL';
    bot.save(session);
    return bot.out(bot.templates.render('tanya_nama'), 'rules', 'pesan');
  }

  return bot.summary(session, menus, branches);
}

export function parseName(bot, raw, norm, branches) {
  const value = String(raw ?? '').trim();
  if (value.length < 2 || value.length > 40) return null;
  if (!/^[\p{L}.'\-\s]+$/u.test(value)) return null;
  if (NAME_BLOCKLIST.has(norm)) return null;
  if (branches.some((branch) => normalize(branch.name) === norm || normalize(branch.id) === norm)) return null;
  if (resolveBranch(norm, branches)) return null;
  return value;
}

export function advance(bot, session, menus, branches) {
  const draft = session.draft;
  session.failCount = 0;

  if (!draft.items.length) {
    session.botState = 'PILIH_MENU';
    bot.save(session);
    return bot.out(bot.templates.render('tanya_menu'), 'rules', 'pesan');
  }
  if (!draft.branchId) {
    session.botState = 'ALAMAT_ATAU_AMBIL';
    bot.save(session);
    const daftar = branches.map((branch) => `• ${branch.name}${branch.address ? ` (${branch.address})` : ''}${branch.is_open === 0 ? ' (Tutup)' : ''}`).join('\n');
    return bot.out(bot.templates.render('tanya_cabang', { daftar }), 'rules', 'pesan');
  }
  if (!draft.customerName) {
    session.botState = 'ALAMAT_ATAU_AMBIL';
    bot.save(session);
    return bot.out(bot.templates.render('tanya_nama'), 'rules', 'pesan');
  }
  return bot.summary(session, menus, branches);
}

export function summary(bot, session, menus, branches) {
  const draft = session.draft;
  const lines = [];
  let total = 0;
  for (const item of draft.items) {
    const menu = menus.find((candidate) => candidate.id === item.menuId);
    if (!menu) continue;
    const subtotal = menu.price * item.qty;
    total += subtotal;
    lines.push(`• ${item.qty}x ${menu.name} — ${formatRupiah(subtotal)}`);
  }

  if (!lines.length) {
    clearDraft(draft);
    session.botState = 'PILIH_MENU';
    bot.save(session);
    return bot.out(bot.templates.render('tanya_menu'), 'rules', 'pesan');
  }

  draft.kind = 'order';
  session.botState = 'KONFIRMASI';
  session.failCount = 0;
  bot.save(session);
  return bot.out(bot.templates.render('konfirmasi', {
    nama: draft.customerName,
    ringkasan: lines.join('\n'),
    cabang: branches.find((branch) => branch.id === draft.branchId)?.name || draft.branchId,
    total: formatRupiah(total),
  }), 'rules', 'pesan');
}
