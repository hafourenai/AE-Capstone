import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalize } from './normalize.js';
import { applyMenuRevision } from './services/menuRevision.js';

export function openDatabase(filename) {
  fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  const db = new Database(filename);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');

  const initSchema = db.transaction(() => {
    db.exec(`
    CREATE TABLE IF NOT EXISTS branches (id TEXT PRIMARY KEY, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, is_open INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS menus (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Lainnya', price INTEGER NOT NULL CHECK(price >= 0), active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS customer_orders (
      id INTEGER PRIMARY KEY, reference_number TEXT NOT NULL UNIQUE, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL,
      branch_id TEXT NOT NULL REFERENCES branches(id), notes TEXT, total_amount INTEGER NOT NULL CHECK(total_amount >= 0),
      status TEXT NOT NULL CHECK(status IN ('NEW','CONFIRMED','PROCESSING','COMPLETED','CANCELLED')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS customer_order_items (
      id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE, menu_id TEXT,
      menu_name_snapshot TEXT NOT NULL, unit_price_snapshot INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK(quantity > 0),
      subtotal INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS customer_complaints (
      id INTEGER PRIMARY KEY, reference_number TEXT NOT NULL UNIQUE, customer_name TEXT NOT NULL, customer_phone TEXT NOT NULL,
      branch_id TEXT REFERENCES branches(id), category TEXT, description TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('NEW','IN_REVIEW','IN_PROGRESS','RESOLVED','CLOSED')),
      admin_notes TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_orders_status_created ON customer_orders(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_orders_branch ON customer_orders(branch_id);
    CREATE INDEX IF NOT EXISTS idx_orders_phone ON customer_orders(customer_phone);
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON customer_order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_complaints_status_created ON customer_complaints(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_complaints_branch ON customer_complaints(branch_id);
  `);

  // Migrasi additive: dukung foto menu opsional.
  if (!db.prepare('PRAGMA table_info(menus)').all().some(col => col.name === 'image_url')) {
    db.exec("ALTER TABLE menus ADD COLUMN image_url TEXT NOT NULL DEFAULT ''");
  }

  // Migrasi additive: tambah kolom source jika belum ada
  const orderColumns = db.prepare("PRAGMA table_info(customer_orders)").all();
  if (!orderColumns.some(col => col.name === 'source')) {
    db.exec("ALTER TABLE customer_orders ADD COLUMN source TEXT NOT NULL DEFAULT 'WEB' CHECK(source IN ('WEB','WHATSAPP'))");
    db.exec("CREATE INDEX IF NOT EXISTS idx_orders_source ON customer_orders(source)");
  }

  const complaintColumns = db.prepare("PRAGMA table_info(customer_complaints)").all();
  if (!complaintColumns.some(col => col.name === 'source')) {
    db.exec("ALTER TABLE customer_complaints ADD COLUMN source TEXT NOT NULL DEFAULT 'WEB' CHECK(source IN ('WEB','WHATSAPP'))");
    db.exec("CREATE INDEX IF NOT EXISTS idx_complaints_source ON customer_complaints(source)");
  }
  if (!orderColumns.some(col => col.name === 'whatsapp_conversation_id')) {
    db.exec('ALTER TABLE customer_orders ADD COLUMN whatsapp_conversation_id INTEGER REFERENCES whatsapp_conversations(id)');
  }
  if (!orderColumns.some(col => col.name === 'tracking_token')) {
    db.exec('ALTER TABLE customer_orders ADD COLUMN tracking_token TEXT');
  }
  if (!orderColumns.some(col => col.name === 'status_note')) {
    db.exec('ALTER TABLE customer_orders ADD COLUMN status_note TEXT');
  }
  
  // Migrasi payment fields untuk checkout e-commerce
  if (!orderColumns.some(col => col.name === 'payment_method')) {
    db.exec("ALTER TABLE customer_orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'COD' CHECK(payment_method IN ('COD','QRIS','TRANSFER'))");
  }
  if (!orderColumns.some(col => col.name === 'payment_status')) {
    db.exec("ALTER TABLE customer_orders ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'COD_UNPAID' CHECK(payment_status IN ('WAITING_PAYMENT','PAID','COD_UNPAID','REJECTED'))");
  }
  if (!orderColumns.some(col => col.name === 'paid_at')) {
    db.exec('ALTER TABLE customer_orders ADD COLUMN paid_at TEXT');
  }
  // Create index untuk payment_status setelah kolom ditambahkan
  db.exec('CREATE INDEX IF NOT EXISTS idx_orders_payment_status ON customer_orders(payment_status, created_at DESC)');
  
  if (!complaintColumns.some(col => col.name === 'whatsapp_conversation_id')) {
    db.exec('ALTER TABLE customer_complaints ADD COLUMN whatsapp_conversation_id INTEGER REFERENCES whatsapp_conversations(id)');
  }
  if (!complaintColumns.some(col => col.name === 'tracking_token')) {
    db.exec('ALTER TABLE customer_complaints ADD COLUMN tracking_token TEXT');
  }
  if (!complaintColumns.some(col => col.name === 'status_note')) {
    db.exec('ALTER TABLE customer_complaints ADD COLUMN status_note TEXT');
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_tracking_token ON customer_orders(tracking_token) WHERE tracking_token IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_complaints_tracking_token ON customer_complaints(tracking_token) WHERE tracking_token IS NOT NULL;
    CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES customer_orders(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      note TEXT,
      actor TEXT NOT NULL DEFAULT 'SYSTEM',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_order_history_order ON order_status_history(order_id, created_at ASC, id ASC);
    CREATE TABLE IF NOT EXISTS complaint_status_history (
      id INTEGER PRIMARY KEY,
      complaint_id INTEGER NOT NULL REFERENCES customer_complaints(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      note TEXT,
      actor TEXT NOT NULL DEFAULT 'SYSTEM',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_complaint_history_complaint ON complaint_status_history(complaint_id, created_at ASC, id ASC);
  `);

  // Backfill token pelacakan & riwayat status baseline untuk data lama secara idempoten.
  const backfillTracking = db.transaction(() => {
    const ordersMissingToken = db.prepare("SELECT id FROM customer_orders WHERE tracking_token IS NULL OR tracking_token = ''").all();
    const setOrderToken = db.prepare('UPDATE customer_orders SET tracking_token = ? WHERE id = ?');
    for (const row of ordersMissingToken) {
      setOrderToken.run(crypto.randomBytes(12).toString('hex'), row.id);
    }

    const complaintsMissingToken = db.prepare("SELECT id FROM customer_complaints WHERE tracking_token IS NULL OR tracking_token = ''").all();
    const setComplaintToken = db.prepare('UPDATE customer_complaints SET tracking_token = ? WHERE id = ?');
    for (const row of complaintsMissingToken) {
      setComplaintToken.run(crypto.randomBytes(12).toString('hex'), row.id);
    }

    const ordersMissingHistory = db.prepare(
      'SELECT id, status, status_note, created_at, updated_at FROM customer_orders o WHERE NOT EXISTS (SELECT 1 FROM order_status_history h WHERE h.order_id = o.id)'
    ).all();
    const insertOrderHist = db.prepare('INSERT INTO order_status_history(order_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const o of ordersMissingHistory) {
      insertOrderHist.run(o.id, 'NEW', o.status === 'NEW' ? (o.status_note || null) : null, 'SYSTEM', o.created_at);
      if (o.status !== 'NEW') {
        insertOrderHist.run(o.id, o.status, o.status_note || null, 'SYSTEM', o.updated_at || o.created_at);
      }
    }

    const complaintsMissingHistory = db.prepare(
      'SELECT id, status, status_note, created_at, updated_at FROM customer_complaints c WHERE NOT EXISTS (SELECT 1 FROM complaint_status_history h WHERE h.complaint_id = c.id)'
    ).all();
    const insertComplaintHist = db.prepare('INSERT INTO complaint_status_history(complaint_id, status, note, actor, created_at) VALUES (?, ?, ?, ?, ?)');
    for (const c of complaintsMissingHistory) {
      insertComplaintHist.run(c.id, 'NEW', c.status === 'NEW' ? (c.status_note || null) : null, 'SYSTEM', c.created_at);
      if (c.status !== 'NEW') {
        insertComplaintHist.run(c.id, c.status, c.status_note || null, 'SYSTEM', c.updated_at || c.created_at);
      }
    }
  });
  backfillTracking();

  // Tabel WhatsApp
  db.exec(`
    CREATE TABLE IF NOT EXISTS whatsapp_conversations (
      id INTEGER PRIMARY KEY, phone TEXT NOT NULL UNIQUE, chat_id TEXT, customer_name TEXT,
      state TEXT NOT NULL DEFAULT 'AI_ACTIVE' CHECK(state IN ('AI_ACTIVE','WAITING_ADMIN','ADMIN_ACTIVE')),
      last_message_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS whatsapp_messages (
      id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES whatsapp_conversations(id) ON DELETE CASCADE,
      waha_message_id TEXT UNIQUE, direction TEXT NOT NULL CHECK(direction IN ('INBOUND','OUTBOUND')),
      sender_type TEXT NOT NULL CHECK(sender_type IN ('CUSTOMER','AI','ADMIN')), content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS whatsapp_pending_actions (
      id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES whatsapp_conversations(id) ON DELETE CASCADE,
      action_type TEXT NOT NULL CHECK(action_type IN ('ORDER_CONFIRMATION','COMPLAINT_CONFIRMATION')),
      payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','CONFIRMED','CANCELLED','EXPIRED')),
      expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS wa_processed_messages (
      message_id TEXT PRIMARY KEY,
      phone TEXT,
      received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS wa_message_logs (
      id INTEGER PRIMARY KEY,
      conversation_id INTEGER,
      phone TEXT,
      raw TEXT,
      norm TEXT,
      layer TEXT,
      intent TEXT,
      result TEXT,
      process_ms INTEGER,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS failed_messages (
      id INTEGER PRIMARY KEY,
      conversation_id INTEGER,
      phone TEXT,
      raw TEXT,
      norm TEXT,
      reason TEXT,
      layer TEXT,
      resolved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS learned_examples (
      id INTEGER PRIMARY KEY,
      phrase_raw TEXT NOT NULL,
      phrase_norm TEXT NOT NULL UNIQUE,
      intent TEXT NOT NULL,
      items_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_wa_logs_created ON wa_message_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_failed_resolved ON failed_messages(resolved, created_at);
    CREATE INDEX IF NOT EXISTS idx_learned_phrase ON learned_examples(phrase_norm, active);
    CREATE INDEX IF NOT EXISTS idx_wa_msg_id ON whatsapp_messages(waha_message_id);
    CREATE INDEX IF NOT EXISTS idx_wa_msg_conv_created ON whatsapp_messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_wa_conv_phone ON whatsapp_conversations(phone);
    CREATE INDEX IF NOT EXISTS idx_wa_pending_status ON whatsapp_pending_actions(status);
    CREATE INDEX IF NOT EXISTS idx_wa_pending_conv_lookup ON whatsapp_pending_actions(conversation_id, action_type, status);
    CREATE INDEX IF NOT EXISTS idx_wa_processed_received ON wa_processed_messages(received_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_pending_idempotency
      ON whatsapp_pending_actions(conversation_id, action_type, status)
      WHERE status = 'PENDING';
  `);

  const conversationColumns = db.prepare("PRAGMA table_info(whatsapp_conversations)").all();
  if (!conversationColumns.some(col => col.name === 'chat_id')) {
    db.exec('ALTER TABLE whatsapp_conversations ADD COLUMN chat_id TEXT');
  }
  if (!conversationColumns.some(col => col.name === 'paused_until')) {
    db.exec('ALTER TABLE whatsapp_conversations ADD COLUMN paused_until TEXT');
  }
  if (!conversationColumns.some(col => col.name === 'is_resolved')) {
    db.exec('ALTER TABLE whatsapp_conversations ADD COLUMN is_resolved INTEGER NOT NULL DEFAULT 0');
  }
  if (!conversationColumns.some(col => col.name === 'internal_notes')) {
    db.exec("ALTER TABLE whatsapp_conversations ADD COLUMN internal_notes TEXT NOT NULL DEFAULT ''");
  }
  const messageColumns = db.prepare("PRAGMA table_info(whatsapp_messages)").all();
  if (!messageColumns.some(col => col.name === 'delivery_status')) {
    db.exec("ALTER TABLE whatsapp_messages ADD COLUMN delivery_status TEXT NOT NULL DEFAULT 'SENT'");
  }
  if (!messageColumns.some(col => col.name === 'error_message')) {
    db.exec('ALTER TABLE whatsapp_messages ADD COLUMN error_message TEXT');
  }
  const branchColumns = db.prepare("PRAGMA table_info(branches)").all();
  if (!branchColumns.some(col => col.name === 'is_open')) {
    db.exec('ALTER TABLE branches ADD COLUMN is_open INTEGER NOT NULL DEFAULT 1');
  }
  if (!branchColumns.some(col => col.name === 'address')) {
    db.exec("ALTER TABLE branches ADD COLUMN address TEXT NOT NULL DEFAULT ''");
  }

  const menuColumns = db.prepare("PRAGMA table_info(menus)").all();
  if (!menuColumns.some(col => col.name === 'category')) db.exec("ALTER TABLE menus ADD COLUMN category TEXT NOT NULL DEFAULT 'Lainnya'");
  if (!menuColumns.some(col => col.name === 'stock')) db.exec('ALTER TABLE menus ADD COLUMN stock INTEGER NOT NULL DEFAULT 999');
  if (!menuColumns.some(col => col.name === 'description')) db.exec("ALTER TABLE menus ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  if (!menuColumns.some(col => col.name === 'aliases')) db.exec("ALTER TABLE menus ADD COLUMN aliases TEXT NOT NULL DEFAULT '[]'");

  // ── Katalog & pengaturan yang editable dari dashboard ──
  db.exec(`
    CREATE TABLE IF NOT EXISTS menu_aliases (
      id INTEGER PRIMARY KEY,
      menu_id TEXT NOT NULL REFERENCES menus(id) ON DELETE CASCADE,
      alias_norm TEXT NOT NULL,
      alias_raw TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(menu_id, alias_norm)
    );
    CREATE INDEX IF NOT EXISTS idx_menu_alias_norm ON menu_aliases(alias_norm);
    CREATE INDEX IF NOT EXISTS idx_menu_alias_menu ON menu_aliases(menu_id);

    CREATE TABLE IF NOT EXISTS business_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS message_templates (
      key TEXT PRIMARY KEY,
      content TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS wa_quick_replies (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      content TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const quickReplyCount = db.prepare('SELECT COUNT(*) AS count FROM wa_quick_replies').get().count;
  if (!quickReplyCount) {
    const seedQuickReply = db.prepare('INSERT OR IGNORE INTO wa_quick_replies(id, label, content, sort_order) VALUES (?, ?, ?, ?)');
    [
      ['greeting', 'Halo Kak, terima kasih sudah menghu...', 'Halo Kak, terima kasih sudah menghubungi Sambal Joelid! 🌶️ Ada yang bisa kami bantu hari ini?', 1],
      ['delivery_web', 'Untuk pesan antar, Kakak bisa pesan l...', 'Untuk pesan antar, Kakak bisa pesan langsung melalui website kami di https://sambal-joelid.vercel.app ya Kak 😊', 2],
      ['apology_complaint', 'Mohon maaf atas ketidaknyamananny...', 'Mohon maaf atas ketidaknyamanannya ya, Kak 🙏 Keluhan Kakak sudah kami catat dan sedang kami tindak lanjuti.', 3],
      ['thank_you', 'Terima kasih sudah memesan di Sambal...', 'Terima kasih sudah memesan di Sambal Joelid, Kak! Semoga suka dengan hidangannya dan ditunggu pesanan berikutnya ya 🌶️😊', 4],
      ['order_ready', 'Pesanan Kakak sedang disiapkan di d...', 'Pesanan Kakak saat ini sedang kami siapkan di dapur ya Kak. Mohon ditunggu sebentar 🙏', 5],
    ].forEach(([id, label, content, sortOrder]) => seedQuickReply.run(id, label, content, sortOrder));
  }

  // Migrasi alias lama (JSON) ke tabel acuan yang sudah dinormalisasi — sekali saja.
  const aliasMigrationDone = db.prepare("SELECT value FROM business_settings WHERE key = 'aliases_migrated_v1'").get();
  if (!aliasMigrationDone) {
    const legacyAliasRows = db.prepare("SELECT id, aliases FROM menus WHERE aliases IS NOT NULL AND aliases != '' AND aliases != '[]'").all();
    const insertAlias = db.prepare('INSERT OR IGNORE INTO menu_aliases(menu_id, alias_norm, alias_raw) VALUES (?, ?, ?)');
    const migrateAliases = db.transaction((items) => {
      for (const row of items) {
        let aliases = [];
        try { aliases = JSON.parse(row.aliases); } catch { aliases = []; }
        for (const alias of aliases) {
          const raw = String(alias ?? '').trim();
          const norm = normalize(raw);
          if (raw && norm) insertAlias.run(row.id, norm, raw);
        }
      }
      db.prepare("INSERT OR REPLACE INTO business_settings(key, value, updated_at) VALUES ('aliases_migrated_v1', '1', CURRENT_TIMESTAMP)").run();
    });
    migrateAliases(legacyAliasRows);
  }

  const seedSetting = db.prepare('INSERT OR IGNORE INTO business_settings(key, value) VALUES (?, ?)');
  [['opening_hours', 'Setiap hari 09.00 - 21.00 WIB'], ['address', ''], ['phone', ''], ['business_name', 'Sambal Joelid']].forEach(([key, value]) => seedSetting.run(key, value));
  db.prepare("UPDATE business_settings SET value = 'Setiap hari 09.00 - 21.00 WIB' WHERE key = 'opening_hours' AND (value IS NULL OR value = '')").run();

  // ── State bot dipisah dari kolom `state` lama (lihat DECISIONS.md D3) ──
  const conversationColumnsAfter = db.prepare('PRAGMA table_info(whatsapp_conversations)').all();
  if (!conversationColumnsAfter.some(col => col.name === 'bot_state')) {
    db.exec("ALTER TABLE whatsapp_conversations ADD COLUMN bot_state TEXT NOT NULL DEFAULT 'IDLE'");
  }
  if (!conversationColumnsAfter.some(col => col.name === 'draft_order_json')) {
    db.exec('ALTER TABLE whatsapp_conversations ADD COLUMN draft_order_json TEXT');
  }
  if (!conversationColumnsAfter.some(col => col.name === 'fail_count')) {
    db.exec('ALTER TABLE whatsapp_conversations ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0');
  }
  if (!conversationColumnsAfter.some(col => col.name === 'handoff')) {
    db.exec('ALTER TABLE whatsapp_conversations ADD COLUMN handoff INTEGER NOT NULL DEFAULT 0');
  }

  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_conv_chat_id ON whatsapp_conversations(chat_id)');

  // Cart untuk percakapan interaktif order
  db.exec(`
    CREATE TABLE IF NOT EXISTS whatsapp_cart (
      id INTEGER PRIMARY KEY,
      conversation_id INTEGER NOT NULL UNIQUE REFERENCES whatsapp_conversations(id) ON DELETE CASCADE,
      customer_name TEXT,
      branch_id TEXT,
      items_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT,
      step TEXT NOT NULL DEFAULT 'COLLECTING' CHECK(step IN ('COLLECTING','CONFIRMING','DONE')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS idx_wa_cart_conv ON whatsapp_cart(conversation_id);
  `);

  const branchCount = db.prepare('SELECT COUNT(*) AS count FROM branches').get().count;
  if (!branchCount) {
    db.prepare('INSERT INTO branches (id,name,is_open) VALUES (?,?,?)').run('pusat', 'Cabang Pusat', 1);
    db.prepare('INSERT INTO branches (id,name,is_open) VALUES (?,?,?)').run('barat', 'Cabang Barat', 1);
  }
  const count = db.prepare('SELECT COUNT(*) AS count FROM menus').get().count;
  if (!count) {
    const add = db.prepare('INSERT INTO menus (id,name,category,price,stock,active,description) VALUES (?,?,?,?,?,?,?)');
    [['ayam-geprek','Ayam Geprek','Paket',18000,999,1,'Ayam geprek krispi dengan sambal khas'],
     ['lele-goreng','Lele Goreng','Lauk Satuan',16000,999,1,'Lele goreng gurih'],
     ['es-teh','Es Teh Manis','Minuman',5000,999,1,'Es teh manis segar']].forEach((x) => add.run(...x));
  }

  // ── Migrasi: re-kategorisasi menu 'Lainnya' ke kategori yang lebih spesifik ──
  const migrated = db.prepare("SELECT value FROM business_settings WHERE key = 'menu_categories_migrated_v1'").get();
  if (!migrated) {
    db.transaction(() => {
      db.exec(`
        UPDATE menus SET category = CASE
          WHEN name LIKE '%Paket%' AND name LIKE '%Ayam%' THEN 'Paket Ayam'
          WHEN name LIKE '%Paket%' AND (name LIKE '%Lele%' OR name LIKE '%Nila%' OR name LIKE '%Bandeng%') THEN 'Paket Seafood & Ikan'
          WHEN name LIKE '%Paket%' THEN 'Paket Lainnya'
          WHEN name NOT LIKE '%Paket%' AND (name LIKE 'Ayam%' OR name IN ('Ati','Ceker','Kulit','Usus')) THEN 'Lauk Ayam (Satuan)'
          WHEN name NOT LIKE '%Paket%' AND (name LIKE 'Lele%' OR name LIKE 'Nila%' OR name LIKE 'Bandeng%' OR name IN ('Cumi','Jambal','Peda','Sepat','Jukut')) THEN 'Lauk Seafood & Ikan (Satuan)'
          WHEN name NOT LIKE '%Paket%' AND (name IN ('Nasi','Tahu','Tempe','Telor','Terong','Jengkol','Pete','Kangkung','Kol','Toge','Lalapan','Sambel','Belah') OR name LIKE 'Nasi %' OR name = 'Mie Goreng') THEN 'Lauk & Sayur Satuan'
          WHEN name NOT LIKE '%Paket%' AND name NOT LIKE 'Nasi%' AND (name LIKE 'Aqua%' OR name LIKE 'Es %' OR name LIKE 'Teh %' OR name = 'Teh Manis' OR name = 'Teh Tawar') THEN 'Minuman'
          WHEN name LIKE '%Packing%' OR name LIKE '%Thinwall%' OR name LIKE '%Injection%' THEN 'Kemasan & Tambahan'
          ELSE category
        END
        WHERE category = 'Lainnya';
      `);
      db.prepare("INSERT OR REPLACE INTO business_settings(key, value, updated_at) VALUES ('menu_categories_migrated_v1', '1', CURRENT_TIMESTAMP)").run();
    })();
  }

  // UI activity is separate from last_message_at used by bot session expiry.
  if (!db.prepare('PRAGMA table_info(whatsapp_conversations)').all().some(c => c.name === 'last_activity_at')) {
    db.exec(`ALTER TABLE whatsapp_conversations ADD COLUMN last_activity_at TEXT;
      UPDATE whatsapp_conversations SET last_activity_at = COALESCE(
        (SELECT MAX(created_at) FROM whatsapp_messages WHERE conversation_id=whatsapp_conversations.id), last_message_at, created_at);`);
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS wa_message_activity AFTER INSERT ON whatsapp_messages BEGIN
    UPDATE whatsapp_conversations SET last_activity_at = MAX(COALESCE(last_activity_at, NEW.created_at), NEW.created_at) WHERE id=NEW.conversation_id;
    END;
    CREATE INDEX IF NOT EXISTS idx_wa_activity ON whatsapp_conversations(last_activity_at DESC, id DESC);`);
  });
  
  initSchema();
  applyMenuRevision(db);

  // Merge duplicate whatsapp_conversations sharing the same normalized phone digits.
  db.transaction(() => {
    const rows = db.prepare('SELECT id, phone, chat_id, customer_name, last_activity_at FROM whatsapp_conversations ORDER BY COALESCE(last_activity_at, created_at) DESC, id DESC').all();
    const seen = new Map();
    for (const row of rows) {
      if (!row.phone || String(row.phone).startsWith('lid:')) continue;
      let digits = String(row.phone).split('@')[0].split(':')[0].replace(/\D/g, '');
      if (!digits) continue;
      if (!digits.startsWith('62') && digits.startsWith('0')) digits = `62${digits.slice(1)}`;
      if (!digits.startsWith('62')) digits = `62${digits}`;

      const keeper = seen.get(digits);
      if (!keeper) {
        seen.set(digits, row);
        if (row.phone !== digits) {
          const conflict = db.prepare('SELECT id FROM whatsapp_conversations WHERE phone = ? AND id != ?').get(digits, row.id);
          if (!conflict) db.prepare('UPDATE whatsapp_conversations SET phone = ? WHERE id = ?').run(digits, row.id);
        }
      } else {
        db.prepare('UPDATE whatsapp_messages SET conversation_id = ? WHERE conversation_id = ?').run(keeper.id, row.id);
        db.prepare('UPDATE whatsapp_pending_actions SET conversation_id = ? WHERE conversation_id = ?').run(keeper.id, row.id);
        db.prepare('DELETE FROM whatsapp_cart WHERE conversation_id = ?').run(row.id);
        db.prepare('DELETE FROM whatsapp_conversations WHERE id = ?').run(row.id);
        if (!keeper.customer_name && row.customer_name) {
          db.prepare('UPDATE whatsapp_conversations SET customer_name = ? WHERE id = ?').run(row.customer_name, keeper.id);
          keeper.customer_name = row.customer_name;
        }
      }
    }

    // Also merge unlinked LID / non-standard-phone rows that share the exact same customer_name as a real 628... row.
    const remaining = db.prepare('SELECT id, phone, chat_id, customer_name, last_activity_at FROM whatsapp_conversations ORDER BY COALESCE(last_activity_at, created_at) DESC, id DESC').all();
    const realByName = new Map();
    for (const row of remaining) {
      const nameKey = String(row.customer_name || '').trim().toLowerCase();
      if (!nameKey) continue;
      if (/^628\d{7,12}$/.test(String(row.phone || ''))) {
        if (!realByName.has(nameKey)) realByName.set(nameKey, row);
      }
    }
    for (const row of remaining) {
      const nameKey = String(row.customer_name || '').trim().toLowerCase();
      if (!nameKey) continue;
      const isPseudoPhone = String(row.phone || '').startsWith('lid:') || !/^628\d{7,12}$/.test(String(row.phone || ''));
      const keeper = realByName.get(nameKey);
      if (isPseudoPhone && keeper && keeper.id !== row.id) {
        db.prepare('UPDATE whatsapp_messages SET conversation_id = ? WHERE conversation_id = ?').run(keeper.id, row.id);
        db.prepare('UPDATE whatsapp_pending_actions SET conversation_id = ? WHERE conversation_id = ?').run(keeper.id, row.id);
        db.prepare('DELETE FROM whatsapp_cart WHERE conversation_id = ?').run(row.id);
        db.prepare('DELETE FROM whatsapp_conversations WHERE id = ?').run(row.id);
      }
    }
  })();

  // Remove legacy {lacak_section} placeholder from existing message_templates rows once.
  const lacakCleaned = db.prepare("SELECT value FROM business_settings WHERE key = 'templates_lacak_removed_v1'").get();
  if (!lacakCleaned) {
    db.transaction(() => {
      db.prepare("UPDATE message_templates SET content = REPLACE(content, '{lacak_section}', ''), updated_at = CURRENT_TIMESTAMP WHERE content LIKE '%{lacak_section}%'").run();
      db.prepare("INSERT OR REPLACE INTO business_settings(key, value, updated_at) VALUES ('templates_lacak_removed_v1', '1', CURRENT_TIMESTAMP)").run();
    })();
  }

  return db;
}

export const orderTransitions = { NEW: ['CONFIRMED', 'CANCELLED'], CONFIRMED: ['PROCESSING', 'CANCELLED'], PROCESSING: ['COMPLETED', 'CANCELLED'], COMPLETED: [], CANCELLED: [] };
export const complaintTransitions = { NEW: ['IN_REVIEW'], IN_REVIEW: ['IN_PROGRESS', 'CLOSED'], IN_PROGRESS: ['RESOLVED', 'CLOSED'], RESOLVED: ['CLOSED'], CLOSED: [] };
