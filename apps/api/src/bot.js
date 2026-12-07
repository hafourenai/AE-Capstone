import { isBareNumber, normalize } from './normalize.js';
import { matchRule, matchStateRule } from './rules.js';
import { extractQuantity } from './menuMatcher.js';
import { resolveBranch } from './services/cartManager.js';
import { addDraftItem, clearDraft, emptyDraft, removeDraftItem, SESSION_RESET_MINUTES } from './state.js';
import { formatMenuList, formatRupiah } from './templates.js';
import { normalizePhoneNumber } from './webhook.js';
import {
  ensureTrackingToken,
  formatStatusNoteSection,
  formatTrackLinkSection,
  STATUS_LABELS,
} from './services/tracking.js';

export function extractReferenceCode(raw) {
  const match = String(raw ?? '').toUpperCase().match(/\b((?:ORD|CMP)-[A-Z0-9]+(?:-[A-Z0-9]+)*)\b/);
  return match ? match[1] : null;
}

const NAME_BLOCKLIST = new Set([
  'nama', 'saya', 'aku', 'kak', 'kakak', 'bapak', 'ibu', 'pak', 'bu', 'mas', 'mba',
  'admin', 'ya', 'tidak', 'batal', 'pesan', 'order', 'menu',
  'timur', 'utara', 'selatan', 'tengah', 'pesanan', 'makanan',
]);

/**
 * Orkestrasi pemahaman pesan: rules -> fuzzy -> LLM -> tanya balik/handoff.
 * Handler tidak mengirim pesan; ia mengembalikan { reply, layer, intent }.
 */
export class BotHandler {
  constructor({ db, catalog, matcher, llm, bridge, templates, state, logger = console }) {
    this.db = db;
    this.catalog = catalog;
    this.matcher = matcher;
    this.llm = llm;
    this.bridge = bridge;
    this.templates = templates;
    this.state = state;
    this.logger = logger;
  }

  async handle({ conversationId, phone, raw, norm: providedNorm, previousLastMessageAt }) {
    const session = this.state.get(conversationId);
    if (!session) return null;
    if (session.handoff || session.botState === 'HANDOFF') return null;

    const lowerRaw = String(raw ?? '').toLowerCase();
    const norm = providedNorm ? normalize(providedNorm) : normalize(lowerRaw);
    if (!norm) return null;

    const menus = await this.catalog.getMenus();
    const branches = this.db.prepare('SELECT id, name, address, is_open FROM branches WHERE active = 1').all();
    const settings = this.settings();

    // ── Deteksi jeda sesi (>= SESSION_RESET_MINUTES sejak pesan terakhir) ──
    // Jika pelanggan chat kembali setelah lama tidak aktif, sambut ulang dengan
    // sapaan + jam operasional, apapun isi pesannya, dan reset state sesi.
    if (previousLastMessageAt) {
      const prevDate = new Date(
        String(previousLastMessageAt).includes('T')
          ? previousLastMessageAt
          : `${String(previousLastMessageAt).replace(' ', 'T')}Z`
      );
      const gapMs = Date.now() - prevDate.getTime();
      if (!Number.isNaN(prevDate.getTime()) && gapMs >= SESSION_RESET_MINUTES * 60_000) {
        // Reset sesi, sambut ulang
        session.botState = 'MENU_UTAMA';
        session.draft = emptyDraft();
        session.failCount = 0;
        session.handoff = false;
        this.state.save(conversationId, session);
        const jamBuka = settings.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
        return this.out(this.templates.render('menu_utama', { jam_buka: jamBuka }), 'rules', 'sapaan');
      }
    }

    const rule = matchRule(norm);

    if (rule?.type === 'admin') return this.handoff(session);

    // Bedakan pembatalan seluruh order dengan pembatalan satu menu.
    // "mie gorengnya batal" tidak boleh menghapus item lain.
    const partialCancellation = this.isPartialCancellation(norm);
    if (partialCancellation) {
      const result = await this.removeMentionedItems(session, norm, menus);
      if (result) return result;
    }
    if (rule?.type === 'batal') return this.cancel(session);
    if (rule?.type === 'jam') return this.jam(session, settings);
    if (rule?.type === 'lokasi') return this.lokasi(session, settings, branches);

    const rawRef = extractReferenceCode(raw);
    if (rawRef && !['KELUHAN_DESKRIPSI', 'KELUHAN_NAMA'].includes(session.botState)) {
      return this.cekStatus(session, conversationId, phone, rawRef);
    }

    // Menu utama deterministik:
    // Jika pelanggan berada di state IDLE dan mengirim angka 1, 2, 3, atau 4
    if (session.botState === 'IDLE') {
      if (norm === '1') {
        session.botState = 'PILIH_MENU';
        session.failCount = 0;
        this.save(session);
        return this.out(this.templates.render('tanya_menu'), 'rules', 'pesan');
      }
      if (norm === '2') {
        session.draft.kind = 'complaint';
        session.botState = 'KELUHAN_DESKRIPSI';
        session.failCount = 0;
        this.save(session);
        return this.out(this.templates.render('tanya_keluhan'), 'rules', 'keluhan');
      }
      if (norm === '3') {
        return this.handoff(session);
      }
      if (norm === '4') {
        session.botState = 'CEK_STATUS';
        session.failCount = 0;
        this.save(session);
        return this.out(this.templates.render('tanya_referensi'), 'rules', 'cek_status');
      }
      if (rule?.type === 'sapaan') {
        session.botState = 'MENU_UTAMA';
        session.failCount = 0;
        this.save(session);
        const jamBuka = settings.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
        return this.out(this.templates.render('menu_utama', { jam_buka: jamBuka }), 'rules', 'menu_utama');
      }
    }

    if (session.botState === 'MENU_UTAMA') {
      if (norm === '1') {
        session.botState = 'PILIH_MENU';
        session.failCount = 0;
        this.save(session);
        return this.out(this.templates.render('tanya_menu'), 'rules', 'pesan');
      }
      if (norm === '2') {
        session.draft.kind = 'complaint';
        session.botState = 'KELUHAN_DESKRIPSI';
        session.failCount = 0;
        this.save(session);
        return this.out(this.templates.render('tanya_keluhan'), 'rules', 'keluhan');
      }
      if (norm === '3') {
        return this.handoff(session);
      }
      if (norm === '4') {
        session.botState = 'CEK_STATUS';
        session.failCount = 0;
        this.save(session);
        return this.out(this.templates.render('tanya_referensi'), 'rules', 'cek_status');
      }
      if (rule?.type === 'menu') return this.menu(session, menus);
      if (rule?.type === 'mau_pesan') return this.tanyaMenu(session);
      if (rule?.type === 'sapaan') return this.sapaan(session, settings);
      if (rule?.type === 'cek_status') return this.cekStatus(session, conversationId, phone, rawRef);

      // Jika mengirim angka selain 1, 2, 3, 4 di MENU_UTAMA
      if (isBareNumber(norm)) {
        return this.out(this.templates.render('pilihan_tidak_valid'), 'rules', 'menu_utama');
      }

      // Jika bukan angka (misal langsung menyebut nama menu atau pesan), pindah ke PILIH_MENU dan lanjutkan
      session.botState = 'PILIH_MENU';
    }

    if (session.botState === 'CEK_STATUS') {
      if (
        norm === 'cek' ||
        norm === 'terakhir' ||
        norm === 'terbaru' ||
        norm === 'pesanan saya' ||
        norm === 'keluhan saya' ||
        rule?.type === 'setuju' ||
        rule?.type === 'cek_status'
      ) {
        return this.cekStatus(session, conversationId, phone, rawRef);
      }
    }

    // State keluhan langkah 1: menerima deskripsi keluhan
    if (session.botState === 'KELUHAN_DESKRIPSI') {
      session.draft.kind = 'complaint';
      session.draft.description = raw;
      session.botState = 'KELUHAN_NAMA';
      session.failCount = 0;
      this.save(session);
      return this.out(this.templates.render('tanya_nama_keluhan'), 'rules', 'keluhan');
    }

    // State keluhan langkah 2: menerima nama pelapor
    if (session.botState === 'KELUHAN_NAMA') {
      session.draft.customerName = raw;
      session.botState = 'KONFIRMASI';
      session.failCount = 0;
      this.save(session);
      return this.out(this.templates.render('keluhan_konfirmasi', {
        nama: session.draft.customerName,
        keluhan: session.draft.description,
      }), 'rules', 'keluhan');
    }

    if (rule?.type === 'menu') return this.menu(session, menus);
    if (rule?.type === 'sapaan') return this.sapaan(session, settings);
    if (rule?.type === 'mau_pesan') return this.tanyaMenu(session);
    if (rule?.type === 'cek_status' && !['KELUHAN_DESKRIPSI', 'KELUHAN_NAMA'].includes(session.botState)) {
      return this.cekStatus(session, conversationId, phone, rawRef);
    }

    if (session.botState === 'KONFIRMASI' && rule?.type === 'setuju') {
      return this.confirm(session, phone, menus);
    }

    // Jawaban atas pertanyaan klarifikasi menu.
    if (session.draft.options?.length) {
      const choice = this.pickOption(norm, session.draft.options);
      if (choice) {
        const qty = extractQuantity(norm) || session.draft.pendingOptionQty;
        if (qty) {
          addDraftItem(session.draft, { menuId: choice.id, qty });
          session.draft.lastMenuId = choice.id;
          session.draft.options = [];
          session.draft.pendingOptionQty = null;
          return this.advance(session, menus, branches);
        }
        session.draft.pendingMenuId = choice.id;
        session.draft.lastMenuId = choice.id;
        session.draft.options = [];
        session.draft.pendingOptionQty = null;
        session.botState = 'PILIH_MENU';
        this.save(session);
        return this.out(this.templates.render('tanya_jumlah', { menu: choice.name }), 'fuzzy', 'pesan');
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
        return this.advance(session, menus, branches);
      }
    }

    // Perubahan singkat merujuk ke menu terakhir yang sedang dibahas.
    const contextualUpdate = this.applyContextualQuantityUpdate(session, norm, menus, branches);
    if (contextualUpdate) return contextualUpdate;

    // Jika sedang menunggu pilihan cabang (belum ada branchId), prioritaskan pencocokan cabang
    // kecuali pelanggan secara eksplisit meminta tambah/ubah menu.
    if (session.botState === 'ALAMAT_ATAU_AMBIL' && !session.draft.branchId && !/\b(tambah|tambahkan|kurangi|hapus)\b/.test(norm)) {
      const branch = resolveBranch(norm, branches) || resolveBranch(lowerRaw, branches);
      if (branch) return this.applyBranchSelection(session, branch, branches, menus);
    }

    // Jika pelanggan meminta ganti/pindah cabang saat sudah ada pesanan di draft
    if (session.draft.items.length > 0 && /\b(?:(?:ganti|ubah|pindah)\s+(?:ke\s+)?(?:cabang|cbng|cbg|outlet)?|(?:cabang|cbng|cbg|outlet))\b/.test(norm)) {
      const explicitBranchSwitch = /\b(ganti|ubah|pindah)\b/.test(norm);
      if (explicitBranchSwitch) {
        const branch = resolveBranch(norm, branches) || resolveBranch(lowerRaw, branches);
        if (branch) return this.applyBranchSelection(session, branch, branches, menus);
      }
    }

    // Proses menu sebelum menganggap pesan sebagai jawaban cabang/nama. Dengan
    // demikian "tambah mie goreng 2" tetap mengubah draft pada state apa pun.
    const match = await this.matcher.search(norm);
    if (match.status === 'ambiguous') {
      for (const item of match.matches) {
        if (item.qty) {
          this.putMatchedItem(session, item, norm);
        }
      }
      return this.askClarify(session, match.ambiguous[0]);
    }
    if (match.status === 'match') {
      const missingQty = match.matches.find((item) => !item.qty);
      for (const item of match.matches) {
        if (item.qty) this.putMatchedItem(session, item, norm);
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
        this.save(session);
        return this.out(this.templates.render('tanya_jumlah', { menu: missingQty.menu.name }), 'fuzzy', 'pesan');
      }
      return this.advance(session, menus, branches);
    }

    // Sedang mengumpulkan cabang/nama.
    if (session.botState === 'ALAMAT_ATAU_AMBIL') {
      const reply = this.collectBranchOrName(session, norm, raw, branches, menus);
      if (reply) return reply;
    }

    // Memori yang sudah disetujui admin: exact match aktif tanpa menunggu deployment.
    const learned = this.db.prepare('SELECT * FROM learned_examples WHERE phrase_norm = ? AND active = 1').get(norm);
    if (learned) {
      let learnedItems = [];
      try { learnedItems = JSON.parse(learned.items_json || '[]'); } catch { learnedItems = []; }
      return this.applyLearned(session, raw, learned.intent, learnedItems, menus, branches, phone);
    }

    // Lapisan 3: LLM.
    return this.askLLM(session, raw, match.candidates, menus, branches, phone);
  }

  settings() {
    return Object.fromEntries(this.db.prepare('SELECT key, value FROM business_settings').all().map((row) => [row.key, row.value]));
  }

  applyLearned(session, raw, intent, items, menus, branches, phone = '') {
    if (intent === 'tanya_menu') return this.menu(session, menus);
    if (intent === 'tanya_jam') return this.jam(session, this.settings());
    if (intent === 'tanya_lokasi') return this.lokasi(session, this.settings(), branches);
    if (intent === 'bicara_admin') return this.handoff(session);
    if (intent === 'batal') return this.cancel(session);
    if (intent === 'cek_status') return this.cekStatus(session, session.conversationId, phone, extractReferenceCode(raw));
    if (intent === 'keluhan') {
      session.draft.kind = 'complaint';
      session.draft.description = raw;
      session.botState = 'KELUHAN_NAMA';
      this.save(session);
      return this.out(this.templates.render('tanya_nama_keluhan'), 'learned', 'keluhan');
    }
    if (intent === 'pesan') {
      for (const item of items) {
        if (menus.some(menu => menu.id === item.menuId)) {
          addDraftItem(session.draft, { menuId: item.menuId, qty: item.qty });
        }
      }
      if (session.draft.items.length) return this.advance(session, menus, branches);
    }
    return this.fail(session);
  }

  learnedExamples(norm, menus) {
    const words = new Set(norm.split(' ').filter(word => word.length > 2));
    return this.db.prepare('SELECT phrase_raw, intent, items_json FROM learned_examples WHERE active = 1 ORDER BY updated_at DESC LIMIT 100').all()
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

  out(reply, layer, intent = null, extra = {}) {
    return { reply, layer, intent, ...extra };
  }

  save(session) {
    this.state.save(session.conversationId, {
      botState: session.botState,
      draft: session.draft,
      failCount: session.failCount,
      handoff: session.handoff,
    });
  }

  menu(session, menus) {
    const daftar = formatMenuList(menus);
    if (!daftar) return this.handoff(session, 'menu_kosong');
    session.botState = 'PILIH_MENU';
    session.failCount = 0;
    this.save(session);
    return this.out(this.templates.render('menu', { daftar }), 'rules', 'tanya_menu');
  }

  sapaan(session, settings = this.settings()) {
    session.failCount = 0;
    this.save(session);
    const jamBuka = settings?.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
    return this.out(this.templates.render('sapaan', { jam_buka: jamBuka }), 'rules', 'sapaan');
  }

  tanyaMenu(session) {
    session.botState = 'PILIH_MENU';
    session.failCount = 0;
    this.save(session);
    return this.out(this.templates.render('tanya_menu'), 'rules', 'pesan');
  }

  jam(session, settings) {
    if (!settings.opening_hours) return this.handoff(session, 'jam_belum_diatur');
    session.failCount = 0;
    this.save(session);
    return this.out(this.templates.render('tanya_jam', { jam_buka: settings.opening_hours }), 'rules', 'tanya_jam');
  }

  lokasi(session, settings, branches = []) {
    const branchLines = Array.isArray(branches) && branches.length
      ? branches.map((b) => `• ${b.name}${b.address ? `: ${b.address}` : ''}`).join('\n')
      : '';
    const alamat = settings.address || branchLines;
    if (!alamat) return this.handoff(session, 'alamat_belum_diatur');
    session.failCount = 0;
    this.save(session);
    return this.out(this.templates.render('tanya_lokasi', { alamat }), 'rules', 'tanya_lokasi');
  }

  cancel(session) {
    clearDraft(session.draft);
    session.botState = 'IDLE';
    session.failCount = 0;
    this.save(session);
    return this.out(this.templates.render('batal'), 'rules', 'batal');
  }

  handoff(session, templateKey = 'handoff') {
    this.state.setHandoff(session.conversationId, session.draft);
    session.handoff = true;
    session.botState = 'HANDOFF';
    return this.out(this.templates.render(templateKey), 'fallback', 'bicara_admin', { handoff: true });
  }

  askClarify(session, ambiguous) {
    const options = ambiguous.options.slice(0, 2);
    session.draft.options = options.map((menu) => ({ id: menu.id, name: menu.name }));
    session.draft.pendingMenuId = null;
    session.draft.pendingOptionQty = extractQuantity(ambiguous.segment);
    session.botState = 'PILIH_MENU';
    session.failCount = 0;
    this.save(session);
    return this.out(this.templates.render('klarifikasi_menu', {
      opsi1: options[0]?.name || '',
      opsi2: options[1]?.name || '',
    }), 'fuzzy', 'pesan');
  }

  pickOption(norm, options) {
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

  isPartialCancellation(norm) {
    const hasCancel = /\b(batalin|batalkan|batal|cancel|tidak jadi|hapus)\b/.test(norm);
    if (!hasCancel) return false;
    return !/^(batal|cancel|tidak jadi|tidak usah|stop|hapus semua|batal semua)( pesan| order)?$/.test(norm);
  }

  async removeMentionedItems(session, norm, menus) {
    const query = norm
      .replace(/\b(batalin|batalkan|batal|cancel|tidak jadi|hapus)\b/g, ' ')
      .replace(/\b(yang|nya)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!query) return null;
    const match = await this.matcher.search(query);
    const ids = match.matches.map((item) => item.menu.id);
    if (!ids.length && match.status === 'ambiguous') return this.askClarify(session, match.ambiguous[0]);
    const existingIds = ids.filter((id) => session.draft.items.some((item) => item.menuId === id));
    if (!existingIds.length) return null;
    for (const id of existingIds) removeDraftItem(session.draft, id);
    session.draft.pendingMenuId = null;
    session.draft.options = [];
    session.draft.lastMenuId = session.draft.items.at(-1)?.menuId || null;
    session.botState = session.draft.items.length ? session.botState : 'PILIH_MENU';
    session.failCount = 0;
    this.save(session);
    const removed = existingIds.map((id) => menus.find((menu) => menu.id === id)?.name).filter(Boolean).join(', ');
    const remaining = session.draft.items.map((item) => {
      const menu = menus.find((candidate) => candidate.id === item.menuId);
      return menu ? `${item.qty}x ${menu.name}` : null;
    }).filter(Boolean);
    const suffix = remaining.length
      ? this.templates.render('sisa_pesanan', { daftar: remaining.join(', ') })
      : this.templates.render('pesanan_kosong');
    return this.out(this.templates.render('item_dibatalkan', { item: removed, sisa_section: suffix }), 'rules', 'ubah_pesanan');
  }

  putMatchedItem(session, item, norm) {
    const existing = session.draft.items.find((draftItem) => draftItem.menuId === item.menu.id);
    if (/\b(tambah|tambahkan)\b/.test(norm) && existing) {
      existing.qty = Math.min(50, existing.qty + item.qty);
    } else {
      addDraftItem(session.draft, { menuId: item.menu.id, qty: item.qty });
    }
    session.draft.lastMenuId = item.menu.id;
  }

  applyContextualQuantityUpdate(session, norm, menus, branches) {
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
    return this.advance(session, menus, branches);
  }

  applyBranchSelection(session, branch, branches, menus) {
    const draft = session.draft;
    session.failCount = 0;
    if (branch.is_open === 0) {
      const openBranches = branches.filter(b => b.is_open === 1);
      if (openBranches.length > 0) {
        const daftarBuka = openBranches.map(b => `• ${b.name}`).join('\n');
        return this.out(this.templates.render('cabang_tutup_pilihan', { cabang: branch.name, daftar: daftarBuka }), 'rules', 'pesan');
      }
      return this.out(this.templates.render('semua_cabang_tutup'), 'rules', 'pesan');
    }
    draft.branchId = branch.id;
    if (!draft.items.length) {
      session.botState = 'PILIH_MENU';
      this.save(session);
      return this.out(this.templates.render('tanya_menu'), 'rules', 'pesan');
    }
    if (!draft.customerName) {
      session.botState = 'ALAMAT_ATAU_AMBIL';
      this.save(session);
      return this.out(this.templates.render('tanya_nama'), 'rules', 'pesan');
    }
    return this.summary(session, menus, branches);
  }

  collectBranchOrName(session, norm, raw, branches, menus) {
    const draft = session.draft;
    session.failCount = 0;

    if (!draft.branchId) {
      const branch = resolveBranch(norm, branches) || resolveBranch(String(raw ?? '').toLowerCase(), branches);
      if (branch) {
        return this.applyBranchSelection(session, branch, branches, menus);
      }
      session.botState = 'ALAMAT_ATAU_AMBIL';
      this.save(session);
      const daftar = branches.map((branchItem) => `• ${branchItem.name}${branchItem.address ? ` (${branchItem.address})` : ''}${branchItem.is_open === 0 ? ' (Tutup)' : ''}`).join('\n');
      return this.out(this.templates.render('tanya_cabang', { daftar }), 'rules', 'pesan');
    }

    if (!draft.customerName) {
      const name = this.parseName(raw, norm, branches);
      if (name) {
        draft.customerName = name;
        return this.summary(session, menus, branches);
      }
      session.botState = 'ALAMAT_ATAU_AMBIL';
      this.save(session);
      return this.out(this.templates.render('tanya_nama'), 'rules', 'pesan');
    }

    return this.summary(session, menus, branches);
  }

  parseName(raw, norm, branches) {
    const value = String(raw ?? '').trim();
    if (value.length < 2 || value.length > 40) return null;
    if (!/^[\p{L}.'\-\s]+$/u.test(value)) return null;
    if (NAME_BLOCKLIST.has(norm)) return null;
    if (branches.some((branch) => normalize(branch.name) === norm || normalize(branch.id) === norm)) return null;
    if (resolveBranch(norm, branches)) return null;
    return value;
  }

  advance(session, menus, branches) {
    const draft = session.draft;
    session.failCount = 0;

    if (!draft.items.length) {
      session.botState = 'PILIH_MENU';
      this.save(session);
      return this.out(this.templates.render('tanya_menu'), 'rules', 'pesan');
    }
    if (!draft.branchId) {
      session.botState = 'ALAMAT_ATAU_AMBIL';
      this.save(session);
      const daftar = branches.map((branch) => `• ${branch.name}${branch.address ? ` (${branch.address})` : ''}${branch.is_open === 0 ? ' (Tutup)' : ''}`).join('\n');
      return this.out(this.templates.render('tanya_cabang', { daftar }), 'rules', 'pesan');
    }
    if (!draft.customerName) {
      session.botState = 'ALAMAT_ATAU_AMBIL';
      this.save(session);
      return this.out(this.templates.render('tanya_nama'), 'rules', 'pesan');
    }
    return this.summary(session, menus, branches);
  }

  summary(session, menus, branches) {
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
      this.save(session);
      return this.out(this.templates.render('tanya_menu'), 'rules', 'pesan');
    }

    draft.kind = 'order';
    session.botState = 'KONFIRMASI';
    session.failCount = 0;
    this.save(session);
    return this.out(this.templates.render('konfirmasi', {
      nama: draft.customerName,
      ringkasan: lines.join('\n'),
      cabang: branches.find((branch) => branch.id === draft.branchId)?.name || draft.branchId,
      total: formatRupiah(total),
    }), 'rules', 'pesan');
  }

  async askLLM(session, raw, candidates, menus, branches, phone) {
    if (!this.llm) return this.fail(session);
    if (this.llm.healthy === false) return this.handoff(session, 'timeout');

    let result;
    try {
      const learnedExamples = this.learnedExamples(normalize(raw), menus);
      const candidateNames = (candidates || []).map((menu) => menu.name);
      for (const example of learnedExamples) {
        for (const name of example.kandidat || []) {
          if (menus.some(menu => menu.name === name) && !candidateNames.includes(name)) candidateNames.push(name);
        }
      }
      result = await this.llm.extract(raw, {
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
      this.llm.healthy = true;
    } catch (error) {
      if (error.code === 'LLM_TIMEOUT') {
        this.state.setHandoff(session.conversationId, session.draft);
        return this.out(this.templates.render('timeout'), 'fallback', null, { handoff: true });
      }
      this.logger.error?.(`[bot] LLM gagal: ${error.message}`);
      return this.fail(session);
    }

    if (!result?.ok || result.needsClarification) return this.fail(session);

    const { intent, items, keluhan } = result.data;
    if (intent === 'tanya_menu') return this.menu(session, menus);
    if (intent === 'tanya_jam') return this.jam(session, this.settings());
    if (intent === 'tanya_lokasi') return this.lokasi(session, this.settings(), branches);
    if (intent === 'bicara_admin') return this.handoff(session);
    if (intent === 'batal') return this.cancel(session);
    if (intent === 'cek_status') return this.cekStatus(session, session.conversationId, phone, extractReferenceCode(raw));

    if (intent === 'keluhan') {
      session.draft.kind = 'complaint';
      session.draft.description = keluhan || raw;
      session.botState = 'KONFIRMASI';
      this.save(session);
      return this.out(this.templates.render('keluhan_konfirmasi', { keluhan: session.draft.description }), 'llm', 'keluhan');
    }

    if (intent === 'konfirmasi') {
      if (session.botState === 'KONFIRMASI') return this.confirm(session, phone, menus);
      return this.advance(session, menus, branches);
    }

    if (intent === 'pesan' || intent === 'ubah_pesanan') {
      let added = 0;
      for (const item of items) {
        const menu = menus.find((candidate) => candidate.name === item.menu) || menus.find((candidate) => normalize(candidate.name) === normalize(item.menu));
        if (!menu) continue;
        addDraftItem(session.draft, { menuId: menu.id, qty: item.qty });
        added += 1;
      }
      if (!added) return this.fail(session);
      return this.advance(session, menus, branches);
    }

    return this.fail(session);
  }

  confirm(session, phone, menus) {
    const draft = session.draft;

    if (draft.kind === 'complaint') {
      try {
        const customerName = draft.customerName || 'Pelanggan';
        const complaint = this.bridge.createComplaint(session.conversationId, customerName, phone, draft.branchId || null, null, draft.description);
        this.state.reset(session.conversationId);
        return this.out(this.templates.render('keluhan_sukses', {
          referensi: complaint.reference,
          nama: customerName,
          lacak_url: complaint.trackingUrl || '',
          lacak_section: formatTrackLinkSection(complaint.trackingUrl, this.templates),
        }), 'rules', 'keluhan');
      } catch (error) {
        this.logger.error?.(`[bot] Gagal simpan keluhan: ${error.message}`);
        return this.handoff(session);
      }
    }

    try {
      const order = this.bridge.createOrderFromConfirmation(
        session.conversationId,
        draft.customerName,
        phone,
        draft.branchId,
        draft.items.map((item) => ({ menuId: item.menuId, quantity: item.qty })),
        draft.notes,
      );
      this.state.reset(session.conversationId);
      return this.out(this.templates.render('sukses', {
        referensi: order.reference,
        total: formatRupiah(order.totalAmount).replace(/^Rp/, 'Rp '),
        nama: draft.customerName,
        lacak_url: order.trackingUrl || '',
        lacak_section: formatTrackLinkSection(order.trackingUrl, this.templates),
      }), 'rules', 'pesan', { order });
    } catch (error) {
      if (error.message === 'BRANCH_CLOSED') {
        const branchName = error.branchName || 'Cabang yang dipilih';
        return this.out(this.templates.render('cabang_tutup_konfirmasi', { cabang: branchName }), 'rules', 'pesan');
      }
      this.logger.error?.(`[bot] Gagal simpan pesanan: ${error.message}`);
      if (/MENU_NOT_FOUND|INSUFFICIENT_STOCK|INVALID_QUANTITY/.test(error.message)) {
        session.botState = 'PILIH_MENU';
        draft.kind = 'order';
        this.save(session);
        return this.out(this.templates.render('stok_habis'), 'rules', 'pesan');
      }
      return this.handoff(session);
    }
  }

  cekStatus(session, conversationId, phone, rawRef = null) {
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
        const row = this.db.prepare(
          'SELECT o.*, b.name AS branch_name FROM customer_orders o LEFT JOIN branches b ON b.id = o.branch_id WHERE UPPER(o.reference_number) = ?'
        ).get(rawRef);
        if (isOwner(row)) { targetKind = 'order'; record = row; }
      } else if (rawRef.startsWith('CMP-')) {
        const row = this.db.prepare(
          'SELECT c.*, b.name AS branch_name FROM customer_complaints c LEFT JOIN branches b ON b.id = c.branch_id WHERE UPPER(c.reference_number) = ?'
        ).get(rawRef);
        if (isOwner(row)) { targetKind = 'complaint'; record = row; }
      }
      session.botState = 'IDLE';
      session.failCount = 0;
      this.save(session);
      if (!record) {
        return this.out(this.templates.render('status_tidak_ditemukan'), 'rules', 'cek_status');
      }
    } else {
      const orders = this.db.prepare(
        'SELECT o.*, b.name AS branch_name FROM customer_orders o LEFT JOIN branches b ON b.id = o.branch_id ORDER BY o.created_at DESC, o.id DESC LIMIT 100'
      ).all().filter(isOwner);
      const complaints = this.db.prepare(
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
          this.save(session);
          return this.out(this.templates.render('status_tidak_ditemukan'), 'rules', 'cek_status');
        }
        session.botState = 'CEK_STATUS';
        session.failCount = 0;
        this.save(session);
        return this.out(this.templates.render('tanya_referensi'), 'rules', 'cek_status');
      }
      session.botState = 'IDLE';
      session.failCount = 0;
      this.save(session);
    }

    const table = targetKind === 'order' ? 'customer_orders' : 'customer_complaints';
    const token = ensureTrackingToken(this.db, table, record.id, record.tracking_token);
    const trackingUrl = this.bridge?.getTrackingUrl?.(record.reference_number, token) || '';
    const statusLabel = STATUS_LABELS[record.status] || record.status;

    if (targetKind === 'order') {
      return this.out(this.templates.render('status_pesanan_detail', {
        referensi: record.reference_number,
        status: statusLabel,
        cabang: record.branch_name || record.branch_id || '-',
        total: formatRupiah(record.total_amount).replace(/^Rp/, 'Rp '),
        catatan: record.status_note || '',
        catatan_section: formatStatusNoteSection(record.status_note, this.templates),
        lacak_url: trackingUrl,
        lacak_section: formatTrackLinkSection(trackingUrl, this.templates),
      }), 'rules', 'cek_status');
    }

    return this.out(this.templates.render('status_keluhan_detail', {
      referensi: record.reference_number,
      status: statusLabel,
      catatan: record.status_note || '',
      catatan_section: formatStatusNoteSection(record.status_note, this.templates),
      lacak_url: trackingUrl,
      lacak_section: formatTrackLinkSection(trackingUrl, this.templates),
    }), 'rules', 'cek_status');
  }

  fail(session) {
    // Jika pelanggan masih di state IDLE (belum ada transaksi / belum memilih layanan),
    // jangan pernah kirim pesan "kurang paham". Sambut mereka dengan sapaan + jam buka + menu utama!
    if (session.botState === 'IDLE') {
      session.botState = 'MENU_UTAMA';
      session.failCount = 0;
      this.save(session);
      const settings = this.settings();
      const jamBuka = settings.opening_hours || 'Setiap hari 09.00 - 21.00 WIB';
      return this.out(this.templates.render('menu_utama', { jam_buka: jamBuka }), 'rules', 'sapaan');
    }

    const failCount = this.state.incrementFail(session.conversationId, session);
    session.failCount = failCount;
    if (failCount >= 2) return this.handoff(session);
    this.save(session);
    return this.out(this.templates.render('tidak_paham'), 'fallback', null);
  }
}
