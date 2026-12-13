import { normalize } from '../normalize.js';
import { matchStateRule } from '../rules.js';
import { extractQuantity } from '../menuMatcher.js';
import { resolveBranch } from '../services/cartManager.js';
import { addDraftItem, removeDraftItem } from '../state.js';

export function handlePendingSelection(bot, session, norm, menus, branches) {
  // Jawaban atas pertanyaan klarifikasi menu.
  if (session.draft.options?.length) {
    const choice = bot.pickOption(norm, session.draft.options);
    if (choice) {
      const qty = extractQuantity(norm) || session.draft.pendingOptionQty;
      if (qty) {
        addDraftItem(session.draft, { menuId: choice.id, qty });
        session.draft.lastMenuId = choice.id;
        session.draft.options = [];
        session.draft.pendingOptionQty = null;
        return bot.advance(session, menus, branches);
      }
      session.draft.pendingMenuId = choice.id;
      session.draft.lastMenuId = choice.id;
      session.draft.options = [];
      session.draft.pendingOptionQty = null;
      session.botState = 'PILIH_MENU';
      bot.save(session);
      return bot.out(bot.templates.render('tanya_jumlah', { menu: choice.name }), 'fuzzy', 'pesan');
    }
  }

  // Menunggu jumlah dari menu yang sudah dipilih.
  if (session.botState === 'PILIH_MENU' && session.draft.pendingMenuId) {
    const stateRule = matchStateRule(norm, 'PILIH_MENU');
    if (stateRule?.type === 'quantity') {
      const menu = menus.find((item) => item.id === session.draft.pendingMenuId);
      session.draft.pendingMenuId = null;
      if (menu) {
        addDraftItem(session.draft, { menuId: menu.id, qty: stateRule.qty });
        session.draft.lastMenuId = menu.id;
      }
      return bot.advance(session, menus, branches);
    }
  }
  return null;
}

export function applyMenuMatch(bot, session, norm, match, menus, branches) {
  if (match.status === 'ambiguous') {
    for (const item of match.matches) {
      if (item.qty) {
        bot.putMatchedItem(session, item, norm);
      }
    }
    return bot.askClarify(session, match.ambiguous[0]);
  }
  if (match.status === 'match') {
    const missingQty = match.matches.find((item) => !item.qty);
    for (const item of match.matches) {
      if (item.qty) bot.putMatchedItem(session, item, norm);
    }
    // Jika pelanggan sekaligus menyebutkan cabang dalam pesan order ("gdg 2 cabang pusat")
    if (!session.draft.branchId && /\b(cabang|cbng|cbg|outlet)\s+/.test(norm)) {
      const branchPart = norm.match(/\b(?:cabang|cbng|cbg|outlet)\s+(.+)$/)?.[1];
      const inlineBranch = branchPart ? resolveBranch(branchPart, branches) : null;
      if (inlineBranch && inlineBranch.is_open !== 0) {
        session.draft.branchId = inlineBranch.id;
      }
    }
    if (missingQty) {
      session.draft.pendingMenuId = missingQty.menu.id;
      session.draft.lastMenuId = missingQty.menu.id;
      session.botState = 'PILIH_MENU';
      bot.save(session);
      return bot.out(bot.templates.render('tanya_jumlah', { menu: missingQty.menu.name }), 'fuzzy', 'pesan');
    }
    return bot.advance(session, menus, branches);
  }
  return null;
}

export function askClarify(bot, session, ambiguous) {
  const options = ambiguous.options.slice(0, 2);
  session.draft.options = options.map((menu) => ({ id: menu.id, name: menu.name }));
  session.draft.pendingMenuId = null;
  session.draft.pendingOptionQty = extractQuantity(ambiguous.segment);
  session.botState = 'PILIH_MENU';
  session.failCount = 0;
  bot.save(session);
  return bot.out(bot.templates.render('klarifikasi_menu', {
    opsi1: options[0]?.name || '',
    opsi2: options[1]?.name || '',
  }), 'fuzzy', 'pesan');
}

export function pickOption(bot, norm, options) {
  const exact = options.find((option) => {
    const name = normalize(option.name);
    return norm === name || norm.includes(name);
  });
  if (exact) return exact;

  // Jawaban seperti "ayam" dipilih dari token yang membedakan opsi
  // "Paket Es Jeruk Ayam" dan "Paket Es Jeruk Nila".
  const replyTokens = new Set(norm.split(' ').filter((token) => token.length > 1));
  const scored = options.map((option) => {
    const own = new Set(normalize(option.name).split(' '));
    const otherTokens = new Set(options.filter((item) => item.id !== option.id)
      .flatMap((item) => normalize(item.name).split(' ')));
    const uniqueHits = [...own].filter((token) => replyTokens.has(token) && !otherTokens.has(token)).length;
    return { option, uniqueHits };
  }).sort((a, b) => b.uniqueHits - a.uniqueHits);
  return scored[0]?.uniqueHits > 0 && scored[0].uniqueHits > (scored[1]?.uniqueHits || 0)
    ? scored[0].option
    : null;
}

export function isPartialCancellation(bot, norm) {
  const hasCancel = /\b(batalin|batalkan|batal|cancel|tidak jadi|hapus)\b/.test(norm);
  if (!hasCancel) return false;
  return !/^(batal|cancel|tidak jadi|tidak usah|stop|hapus semua|batal semua)( pesan| order)?$/.test(norm);
}

export async function removeMentionedItems(bot, session, norm, menus) {
  const query = norm
    .replace(/\b(batalin|batalkan|batal|cancel|tidak jadi|hapus)\b/g, ' ')
    .replace(/\b(yang|nya)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!query) return null;
  const match = await bot.matcher.search(query);
  const ids = match.matches.map((item) => item.menu.id);
  if (!ids.length && match.status === 'ambiguous') return bot.askClarify(session, match.ambiguous[0]);
  const existingIds = ids.filter((id) => session.draft.items.some((item) => item.menuId === id));
  if (!existingIds.length) return null;
  for (const id of existingIds) removeDraftItem(session.draft, id);
  session.draft.pendingMenuId = null;
  session.draft.options = [];
  session.draft.lastMenuId = session.draft.items.at(-1)?.menuId || null;
  session.botState = session.draft.items.length ? session.botState : 'PILIH_MENU';
  session.failCount = 0;
  bot.save(session);
  const removed = existingIds.map((id) => menus.find((menu) => menu.id === id)?.name).filter(Boolean).join(', ');
  const remaining = session.draft.items.map((item) => {
    const menu = menus.find((candidate) => candidate.id === item.menuId);
    return menu ? `${item.qty}x ${menu.name}` : null;
  }).filter(Boolean);
  const suffix = remaining.length
    ? bot.templates.render('sisa_pesanan', { daftar: remaining.join(', ') })
    : bot.templates.render('pesanan_kosong');
  return bot.out(bot.templates.render('item_dibatalkan', { item: removed, sisa_section: suffix }), 'rules', 'ubah_pesanan');
}

export function putMatchedItem(bot, session, item, norm) {
  const existing = session.draft.items.find((draftItem) => draftItem.menuId === item.menu.id);
  if (/\b(tambah|tambahkan)\b/.test(norm) && existing) {
    existing.qty = Math.min(50, existing.qty + item.qty);
  } else {
    addDraftItem(session.draft, { menuId: item.menu.id, qty: item.qty });
  }
  session.draft.lastMenuId = item.menu.id;
}

export function applyContextualQuantityUpdate(bot, session, norm, menus, branches) {
  const menuId = session.draft.pendingMenuId || session.draft.lastMenuId;
  if (!menuId) return null;
  const existing = session.draft.items.find((item) => item.menuId === menuId);
  const qty = extractQuantity(norm);
  if (!qty) return null;
  if (/^(tambah|tambahkan)\s+\d+\s*(lagi|lg)?$/.test(norm) && existing) {
    existing.qty = Math.min(50, existing.qty + qty);
  } else if (/^jadi\s+\d+$/.test(norm) && existing) {
    existing.qty = qty;
  } else {
    return null;
  }
  session.draft.pendingMenuId = null;
  session.draft.lastMenuId = menuId;
  return bot.advance(session, menus, branches);
}
