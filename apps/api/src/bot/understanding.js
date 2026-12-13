import { normalize } from '../normalize.js';
import { addDraftItem } from '../state.js';
import { extractReferenceCode } from './tracking.js';

export function applyLearned(bot, session, raw, intent, items, menus, branches, phone = '') {
  if (intent === 'tanya_menu') return bot.menu(session, menus);
  if (intent === 'tanya_jam') return bot.jam(session, bot.settings());
  if (intent === 'tanya_lokasi') return bot.lokasi(session, bot.settings(), branches);
  if (intent === 'bicara_admin') return bot.handoff(session);
  if (intent === 'batal') return bot.cancel(session);
  if (intent === 'cek_status') return bot.cekStatus(session, session.conversationId, phone, extractReferenceCode(raw));
  if (intent === 'keluhan') {
    session.draft.kind = 'complaint';
    session.draft.description = raw;
    session.botState = 'KELUHAN_NAMA';
    bot.save(session);
    return bot.out(bot.templates.render('tanya_nama_keluhan'), 'learned', 'keluhan');
  }
  if (intent === 'pesan') {
    for (const item of items) {
      if (menus.some(menu => menu.id === item.menuId)) {
        addDraftItem(session.draft, { menuId: item.menuId, qty: item.qty });
      }
    }
    if (session.draft.items.length) return bot.advance(session, menus, branches);
  }
  return bot.fail(session);
}

export function learnedExamples(bot, norm, menus) {
  const words = new Set(norm.split(' ').filter(word => word.length > 2));
  return bot.db.prepare('SELECT phrase_raw, intent, items_json FROM learned_examples WHERE active = 1 ORDER BY updated_at DESC LIMIT 100').all()
    .map(row => {
      let items = [];
      try { items = JSON.parse(row.items_json || '[]'); } catch { items = []; }
      const candidateNames = items.map(item => item.menu).filter(Boolean);
      const overlap = normalize(row.phrase_raw).split(' ').filter(word => words.has(word)).length;
      return {
        score: overlap,
        pesan: row.phrase_raw,
        kandidat: candidateNames,
        output: {
          intent: row.intent,
          items: items.map(item => ({ menu: item.menu, qty: item.qty })),
          waktu: '',
          keluhan: row.intent === 'keluhan' ? row.phrase_raw : '',
        },
      };
    })
    .filter(example => example.score > 0 || norm === normalize(example.pesan))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ score, ...example }) => example);
}

export async function askLLM(bot, session, raw, candidates, menus, branches, phone) {
  if (!bot.llm) return bot.fail(session);
  if (bot.llm.healthy === false) return bot.handoff(session, 'timeout');

  let result;
  try {
    const learnedExamples = bot.learnedExamples(normalize(raw), menus);
    const candidateNames = (candidates || []).map((menu) => menu.name);
    for (const example of learnedExamples) {
      for (const name of example.kandidat || []) {
        if (menus.some(menu => menu.name === name) && !candidateNames.includes(name)) candidateNames.push(name);
      }
    }
    result = await bot.llm.extract(raw, {
      candidates: candidateNames.slice(0, 5),
      context: {
        state: session.botState,
        learnedExamples,
        draft: {
          items: session.draft.items,
          branchId: session.draft.branchId,
          customerName: session.draft.customerName,
        },
      },
    });
    bot.llm.healthy = true;
  } catch (error) {
    if (error.code === 'LLM_TIMEOUT') {
      bot.state.setHandoff(session.conversationId, session.draft);
      return bot.out(bot.templates.render('timeout'), 'fallback', null, { handoff: true });
    }
    bot.logger.error?.(`[bot] LLM gagal: ${error.message}`);
    return bot.fail(session);
  }

  if (!result?.ok || result.needsClarification) return bot.fail(session);

  const { intent, items, keluhan } = result.data;
  if (intent === 'tanya_menu') return bot.menu(session, menus);
  if (intent === 'tanya_jam') return bot.jam(session, bot.settings());
  if (intent === 'tanya_lokasi') return bot.lokasi(session, bot.settings(), branches);
  if (intent === 'bicara_admin') return bot.handoff(session);
  if (intent === 'batal') return bot.cancel(session);
  if (intent === 'cek_status') return bot.cekStatus(session, session.conversationId, phone, extractReferenceCode(raw));

  if (intent === 'keluhan') {
    session.draft.kind = 'complaint';
    session.draft.description = keluhan || raw;
    session.botState = 'KONFIRMASI';
    bot.save(session);
    return bot.out(bot.templates.render('keluhan_konfirmasi', { keluhan: session.draft.description }), 'llm', 'keluhan');
  }

  if (intent === 'konfirmasi') {
    if (session.botState === 'KONFIRMASI') return bot.confirm(session, phone, menus);
    return bot.advance(session, menus, branches);
  }

  if (intent === 'pesan' || intent === 'ubah_pesanan') {
    let added = 0;
    for (const item of items) {
      const menu = menus.find((candidate) => candidate.name === item.menu) || menus.find((candidate) => normalize(candidate.name) === normalize(item.menu));
      if (!menu) continue;
      addDraftItem(session.draft, { menuId: menu.id, qty: item.qty });
      added += 1;
    }
    if (!added) return bot.fail(session);
    return bot.advance(session, menus, branches);
  }

  return bot.fail(session);
}
