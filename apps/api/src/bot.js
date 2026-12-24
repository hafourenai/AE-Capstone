import { normalize } from './normalize.js';
import { matchRule } from './rules.js';
import { resolveBranch } from './services/cartManager.js';
import { handleEntry, resetInactiveSession } from './bot/conversation.js';
import { collectComplaint } from './bot/complaints.js';
import { extractReferenceCode } from './bot/tracking.js';
import * as information from './bot/information.js';
import * as cart from './bot/cart.js';
import * as checkout from './bot/checkout.js';
import * as confirmation from './bot/confirmation.js';
import * as tracking from './bot/tracking.js';
import * as understanding from './bot/understanding.js';
import * as fallback from './bot/fallback.js';

const COMPLAINT_SIGNAL = /\b(komplain|keluhan|kecewa|parah|basi|dingin|mentah|gosong|asin|hambar|bau|tumpah|salah|rusak|telat|lama|kurang|terlalu|tidak sesuai|gak sesuai|ga sesuai|nggak sesuai|gak enak|ga enak|nggak enak|kotor|pelayanan buruk)\b/i;

export { extractReferenceCode } from './bot/tracking.js';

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
    if (session.state === 'ADMIN_ACTIVE' || session.state === 'WAITING_ADMIN' || session.handoff || session.botState === 'HANDOFF') return null;

    const lowerRaw = String(raw ?? '').toLowerCase();
    const norm = providedNorm ? normalize(providedNorm) : normalize(lowerRaw);
    if (!norm) return null;

    const menus = await this.catalog.getMenus();
    const branches = this.db.prepare('SELECT id, name, address, is_open FROM branches WHERE active = 1').all();
    const settings = this.settings();

    const reset = resetInactiveSession(this, session, conversationId, previousLastMessageAt, settings);
    if (reset) return reset;

    const rule = matchRule(norm);
    if (rule?.type === 'admin') return this.handoff(session);

    // Partial cancellation precedes whole-order cancellation.
    if (this.isPartialCancellation(norm)) {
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

    const entry = handleEntry(this, session, norm, rule, settings, menus, conversationId, phone, rawRef);
    if (entry) return entry;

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

    const complaint = collectComplaint(this, session, raw);
    if (complaint) return complaint;

    if (rule?.type === 'menu') return this.menu(session, menus);
    if (rule?.type === 'sapaan') return this.sapaan(session, settings);
    if (rule?.type === 'mau_pesan') return this.tanyaMenu(session);
    if (rule?.type === 'cek_status' && !['KELUHAN_DESKRIPSI', 'KELUHAN_NAMA'].includes(session.botState)) {
      return this.cekStatus(session, conversationId, phone, rawRef);
    }

    if (session.botState === 'KONFIRMASI' && rule?.type === 'setuju') {
      return this.confirm(session, phone, menus);
    }

    const pending = cart.handlePendingSelection(this, session, norm, menus, branches);
    if (pending) return pending;

    const contextualUpdate = this.applyContextualQuantityUpdate(session, norm, menus, branches);
    if (contextualUpdate) return contextualUpdate;

    // Branch selection precedes menu matching unless explicitly editing items.
    if (session.botState === 'ALAMAT_ATAU_AMBIL' && !session.draft.branchId && !/\b(tambah|tambahkan|kurangi|hapus)\b/.test(norm)) {
      const branch = resolveBranch(norm, branches) || resolveBranch(lowerRaw, branches);
      if (branch) return this.applyBranchSelection(session, branch, branches, menus);
    }

    if (session.draft.items.length > 0 && /\b(?:(?:ganti|ubah|pindah)\s+(?:ke\s+)?(?:cabang|cbng|cbg|outlet)?|(?:cabang|cbng|cbg|outlet))\b/.test(norm)) {
      const explicitBranchSwitch = /\b(ganti|ubah|pindah)\b/.test(norm);
      if (explicitBranchSwitch) {
        const branch = resolveBranch(norm, branches) || resolveBranch(lowerRaw, branches);
        if (branch) return this.applyBranchSelection(session, branch, branches, menus);
      }
    }

    // Pesan bernada keluhan harus diklasifikasikan sebelum exact/fuzzy menu match,
    // agar keluhan yang menyebut nama menu tidak berubah menjadi pesanan.
    const match = await this.matcher.search(norm);
    if (session.botState === 'IDLE' && COMPLAINT_SIGNAL.test(raw)) {
      return this.askLLM(session, raw, match.candidates, menus, branches, phone);
    }
    // Menu matching precedes branch/name collection and learned/LLM fallback.
    const matched = cart.applyMenuMatch(this, session, norm, match, menus, branches);
    if (matched) return matched;

    if (session.botState === 'ALAMAT_ATAU_AMBIL') {
      const reply = this.collectBranchOrName(session, norm, raw, branches, menus);
      if (reply) return reply;
    }

    const learned = this.db.prepare('SELECT * FROM learned_examples WHERE phrase_norm = ? AND active = 1').get(norm);
    if (learned) {
      let learnedItems = [];
      try { learnedItems = JSON.parse(learned.items_json || '[]'); } catch { learnedItems = []; }
      return this.applyLearned(session, raw, learned.intent, learnedItems, menus, branches, phone);
    }

    return this.askLLM(session, raw, match.candidates, menus, branches, phone);
  }

  settings() {
    return Object.fromEntries(this.db.prepare('SELECT key, value FROM business_settings').all().map((row) => [row.key, row.value]));
  }

  applyLearned(session, raw, intent, items, menus, branches, phone = '') {
    return understanding.applyLearned(this, session, raw, intent, items, menus, branches, phone);
  }

  learnedExamples(norm, menus) {
    return understanding.learnedExamples(this, norm, menus);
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
    return information.menu(this, session, menus);
  }

  sapaan(session, settings = this.settings()) {
    return information.sapaan(this, session, settings);
  }

  tanyaMenu(session) {
    return information.tanyaMenu(this, session);
  }

  jam(session, settings) {
    return information.jam(this, session, settings);
  }

  lokasi(session, settings, branches = []) {
    return information.lokasi(this, session, settings, branches);
  }

  cancel(session) {
    return fallback.cancel(this, session);
  }

  handoff(session, templateKey = 'handoff') {
    return fallback.handoff(this, session, templateKey);
  }

  askClarify(session, ambiguous) {
    return cart.askClarify(this, session, ambiguous);
  }

  pickOption(norm, options) {
    return cart.pickOption(this, norm, options);
  }

  isPartialCancellation(norm) {
    return cart.isPartialCancellation(this, norm);
  }

  async removeMentionedItems(session, norm, menus) {
    return cart.removeMentionedItems(this, session, norm, menus);
  }

  putMatchedItem(session, item, norm) {
    return cart.putMatchedItem(this, session, item, norm);
  }

  applyContextualQuantityUpdate(session, norm, menus, branches) {
    return cart.applyContextualQuantityUpdate(this, session, norm, menus, branches);
  }

  applyBranchSelection(session, branch, branches, menus) {
    return checkout.applyBranchSelection(this, session, branch, branches, menus);
  }

  collectBranchOrName(session, norm, raw, branches, menus) {
    return checkout.collectBranchOrName(this, session, norm, raw, branches, menus);
  }

  parseName(raw, norm, branches) {
    return checkout.parseName(this, raw, norm, branches);
  }

  advance(session, menus, branches) {
    return checkout.advance(this, session, menus, branches);
  }

  summary(session, menus, branches) {
    return checkout.summary(this, session, menus, branches);
  }

  async askLLM(session, raw, candidates, menus, branches, phone) {
    return understanding.askLLM(this, session, raw, candidates, menus, branches, phone);
  }

  confirm(session, phone, menus) {
    return confirmation.confirm(this, session, phone, menus);
  }

  cekStatus(session, conversationId, phone, rawRef = null) {
    return tracking.cekStatus(this, session, conversationId, phone, rawRef);
  }

  fail(session) {
    return fallback.fail(this, session);
  }
}
