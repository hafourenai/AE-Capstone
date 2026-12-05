import { normalize } from '../normalize.js';

export const JOELID_MENU = [
  ['Nasi Putih',5000,'Nasi', ['nasi']], ['Nasi Daun Jeruk',10000,'Nasi',['nasi jeruk']],
  ['Ayam',20000,'Lauk Ayam (Satuan)',['ayam goreng']], ['Nila',20000,'Lauk Seafood & Ikan (Satuan)',['nila goreng']],
  ['Lele',15000,'Lauk Seafood & Ikan (Satuan)',['lele goreng']], ['Bandeng Presto',18000,'Lauk Seafood & Ikan (Satuan)',['bandeng']],
  ['Telur Dadar',8000,'Lauk & Sayur Satuan',['telor','telur']], ['Tahu',2000,'Lauk & Sayur Satuan',[]], ['Tempe',2000,'Lauk & Sayur Satuan',[]],
  ['Peda',10000,'Lauk Seafood & Ikan (Satuan)',[]], ['Cumi',5000,'Lauk Seafood & Ikan (Satuan)',[]],
  ['Ikan Sepat',5000,'Lauk Seafood & Ikan (Satuan)',['sepat']], ['Ikan Belah',5000,'Lauk Seafood & Ikan (Satuan)',['belah']], ['Ikan Jambal',5000,'Lauk Seafood & Ikan (Satuan)',['jambal']],
  ['Terong Goreng',5000,'Lauk & Sayur Satuan',['terong']], ['Pete',10000,'Lauk & Sayur Satuan',[]], ['Jengkol',5000,'Lauk & Sayur Satuan',[]],
  ['Kulit',5000,'Lauk Ayam (Satuan)',[]], ['Ceker Boneless',8000,'Lauk Ayam (Satuan)',['ceker']], ['Ati',5000,'Lauk Ayam (Satuan)',[]], ['Usus',5000,'Lauk Ayam (Satuan)',[]],
  ['Jukut Goreng',10000,'Lauk Seafood & Ikan (Satuan)',['jukut']], ['Kol Goreng',5000,'Lauk & Sayur Satuan',['kol']], ['Oseng Toge',10000,'Lauk & Sayur Satuan',['toge']], ['Oseng Kangkung',10000,'Lauk & Sayur Satuan',['kangkung']],
  ['Mie Goreng Joelid',17500,'Mie',['mie goreng']], ['Air Mineral',5000,'Minuman',['aqua']], ['Jeruk (Es/Hangat)',15000,'Minuman',['es jeruk','jeruk hangat']],
  ['Pink Lava',10000,'Minuman',[]], ['Es Teh Manis',8000,'Minuman',['es teh']], ['Es Teh Tawar',3000,'Minuman',[]], ['Teh Tawar',2000,'Minuman',[]], ['Sarsaparilla Badak',15000,'Minuman',['badak']], ['Es Batu',2000,'Minuman',[]],
];

export function applyMenuRevision(db) {
  const key = 'joelid_menu_34_v1';
  if (db.prepare('SELECT 1 FROM business_settings WHERE key=?').get(key)) return;
  db.transaction(() => {
    const existing = db.prepare('SELECT id,name FROM menus ORDER BY id').all();
    const used = new Set();
    db.prepare('UPDATE menus SET active=0').run();
    for (const [name, price, category, aliases] of JOELID_MENU) {
      const names = [name, ...aliases].map(normalize);
      const match = existing.find(m => !used.has(m.id) && normalize(m.name) === normalize(name))
        || existing.find(m => !used.has(m.id) && names.includes(normalize(m.name)));
      let id = match?.id || normalize(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (!match) {
        const base = id;
        let suffix = 1;
        while (db.prepare('SELECT 1 FROM menus WHERE id=?').get(id)) id = `${base}-${suffix++}`;
        db.prepare('INSERT INTO menus(id,name,category,price,stock,active) VALUES (?,?,?,?,999,1)').run(id,name,category,price);
      } else db.prepare('UPDATE menus SET name=?,price=?,category=?,active=1 WHERE id=?').run(name,price,category,id);
      used.add(id);
      for (const alias of aliases) db.prepare('INSERT OR IGNORE INTO menu_aliases(menu_id,alias_norm,alias_raw) VALUES (?,?,?)').run(id,normalize(alias),alias);
    }
    db.prepare('INSERT INTO business_settings(key,value) VALUES (?,?)').run(key,'1');
  })();
}
