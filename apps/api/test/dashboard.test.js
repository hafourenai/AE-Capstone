import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../src/database.js';
import { buildForecast, dashboardSummary, dashboardRangeReport } from '../src/services/dashboard.js';
import { applyMenuRevision, JOELID_MENU } from '../src/services/menuRevision.js';
import { CatalogService } from '../src/services/catalog.js';

function database(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'joelid-dashboard-'));
  const filename = path.join(dir,'test.sqlite');
  const db = openDatabase(filename);
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  return db;
}

test('date range report aggregates orders, item details, and complaints with inclusive WIB days', t => {
  const db=database(t);
  const insert=db.prepare("INSERT INTO customer_orders(reference_number,customer_name,customer_phone,branch_id,total_amount,status,source,created_at) VALUES (?,'Test','6281','pusat',?,?,?,?)");
  insert.run('IN','10000','COMPLETED','WEB','2026-12-01 17:00:00');
  insert.run('OUT','10000','COMPLETED','WEB','2026-12-02 17:00:00');
  const order=db.prepare("SELECT id FROM customer_orders WHERE reference_number='IN'").get().id;
  db.prepare("INSERT INTO customer_order_items(order_id,menu_name_snapshot,unit_price_snapshot,quantity,subtotal) VALUES (?,'Nasi',5000,2,10000)").run(order);
  db.prepare("INSERT INTO customer_complaints(reference_number,customer_name,customer_phone,description,status,source,created_at) VALUES ('C1','Test','6281','Keluhan','NEW','WEB','2026-12-01 18:00:00')").run();
  const report=dashboardRangeReport(db,{startDate:'2026-12-02',endDate:'2026-12-02',source:'ALL'});
  assert.equal(report.stats.orders,1);
  assert.equal(report.orders[0].items[0].menu,'Nasi');
  assert.equal(report.complaints.length,1);
  assert.equal(report.stats.complaints,1);
  assert.equal(report.orders[0].branchName,'Cabang Pusat');
});

test('date range report counts sold units from completed orders only', t => {
  const db=database(t);
  const insert=db.prepare("INSERT INTO customer_orders(reference_number,customer_name,customer_phone,branch_id,total_amount,status,source,created_at) VALUES (?,'Test','6281','pusat',10000,?,'WEB','2026-12-02 01:00:00')");
  const completed=insert.run('DONE','COMPLETED').lastInsertRowid;
  const active=insert.run('ACTIVE','PROCESSING').lastInsertRowid;
  const item=db.prepare("INSERT INTO customer_order_items(order_id,menu_name_snapshot,unit_price_snapshot,quantity,subtotal) VALUES (?,'Nasi',5000,?,?)");
  item.run(completed,2,10000); item.run(active,3,15000);
  const report=dashboardRangeReport(db,{startDate:'2026-12-02',endDate:'2026-12-02',source:'ALL'});
  assert.equal(report.stats.units,2);
  assert.equal(report.orders.flatMap(order=>order.items).reduce((sum,row)=>sum+row.quantity,0),5);
});

test('dashboard aggregates beyond pagination and respects WIB, source, and completed value', t => { 
  const db = database(t);
  const insert = db.prepare("INSERT INTO customer_orders(reference_number,customer_name,customer_phone,branch_id,total_amount,status,source,created_at) VALUES (?,'Test','6281','pusat',?,?,?,?)");
  for(let i=0;i<25;i++) insert.run(`WEB-${i}`,10000,'COMPLETED','WEB','2026-11-30 18:00:00');
  insert.run('WA',20000,'NEW','WHATSAPP','2026-12-02 01:00:00');
  insert.run('CANCEL',5000,'CANCELLED','WEB','2026-12-02 01:00:00');
  insert.run('OUTSIDE',99000,'COMPLETED','WEB','2026-11-30 16:59:59');
  const orderId=db.prepare("SELECT id FROM customer_orders WHERE reference_number='WEB-0'").get().id;
  db.prepare("INSERT INTO customer_order_items(order_id,menu_name_snapshot,unit_price_snapshot,quantity,subtotal) VALUES (?,'Nasi',5000,2,10000)").run(orderId);
  db.prepare("INSERT INTO customer_complaints(reference_number,customer_name,customer_phone,description,status,source,created_at) VALUES ('C1','Test','6281','Test','NEW','WEB','2026-12-01 00:00:00')").run();
  const all=dashboardSummary(db,{month:'2026-12'});
  assert.deepEqual(all.stats,{orders:27,activeValue:20000,revenue:250000,completed:25,cancelled:1,units:2,complaints:1});
  assert.equal(all.heat.reduce((n,h)=>n+h.count,0),27);
  assert.equal(all.heat.find(h=>h.day===1 && h.slot===0).count,25);
  assert.equal(all.channels.reduce((n,c)=>n+c.count,0),27);
  const wa=dashboardSummary(db,{month:'2026-12',source:'WHATSAPP'});
  assert.equal(wa.stats.orders,1); assert.equal(wa.stats.revenue,0); assert.equal(wa.stats.complaints,0);
  assert.equal(dashboardSummary(db,{month:'2025-12'}).stats.orders,0);
  assert.throws(()=>dashboardSummary(db,{month:'2026-13'}));
  assert.throws(()=>dashboardSummary(db,{month:'2026-12',source:'INVALID'}));
});

test('menu revision preserves IDs, stock, history and subsequent admin edits', t => {
  const db=database(t);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM menus WHERE active=1').get().n,34);
  for(const [name,price] of JOELID_MENU) assert.equal(db.prepare('SELECT price FROM menus WHERE name=? AND active=1').get(name).price,price);
  db.prepare("DELETE FROM business_settings WHERE key='joelid_menu_34_v1'").run();
  db.prepare("UPDATE menus SET stock=7,price=4000 WHERE name='Nasi Putih'").run();
  const id=db.prepare("SELECT id FROM menus WHERE name='Nasi Putih'").get().id;
  db.prepare("INSERT INTO menus(id,name,price) VALUES ('legacy','Paket Lama',15000)").run();
  db.prepare("INSERT INTO customer_orders(id,reference_number,customer_name,customer_phone,branch_id,total_amount,status) VALUES (1,'OLD','Test','6281','pusat',4000,'COMPLETED')").run();
  db.prepare("INSERT INTO customer_order_items(order_id,menu_id,menu_name_snapshot,unit_price_snapshot,quantity,subtotal) VALUES (1,?,'Nasi Lama',4000,1,4000)").run(id);
  applyMenuRevision(db);
  assert.deepEqual(db.prepare('SELECT price,stock FROM menus WHERE id=?').get(id),{price:5000,stock:7});
  assert.equal(db.prepare("SELECT active FROM menus WHERE id='legacy'").get().active,0);
  assert.equal(db.prepare('SELECT unit_price_snapshot FROM customer_order_items WHERE order_id=1').get().unit_price_snapshot,4000);
  db.prepare('UPDATE menus SET price=6000 WHERE id=?').run(id);
  applyMenuRevision(db);
  assert.equal(db.prepare('SELECT price FROM menus WHERE id=?').get(id).price,6000);
});

test('message activity follows inbound and outbound without changing bot clock on outbound', t => {
  const db=database(t);
  db.prepare("INSERT INTO whatsapp_conversations(id,phone,last_message_at,created_at) VALUES (1,'6281','2026-12-01 01:00:00','2026-12-01 00:00:00')").run();
  const insert=db.prepare('INSERT INTO whatsapp_messages(conversation_id,direction,sender_type,content,created_at) VALUES (1,?,?,?,?)');
  insert.run('INBOUND','CUSTOMER','Halo','2026-12-01 01:00:00');
  insert.run('OUTBOUND','AI','Halo juga','2026-12-01 01:01:00');
  insert.run('OUTBOUND','ADMIN','Pesanan siap','2026-12-01 02:00:00');
  insert.run('INBOUND','CUSTOMER','Late delivery','2026-12-01 00:30:00');
  assert.deepEqual(db.prepare('SELECT last_message_at,last_activity_at FROM whatsapp_conversations WHERE id=1').get(),{last_message_at:'2026-12-01 01:00:00',last_activity_at:'2026-12-01 02:00:00'});
  db.prepare("UPDATE whatsapp_conversations SET state='ADMIN_ACTIVE' WHERE id=1").run();
  assert.equal(db.prepare('SELECT last_activity_at FROM whatsapp_conversations WHERE id=1').get().last_activity_at,'2026-12-01 02:00:00');
});

test('configured CSV does not overwrite revised catalog on normal startup', async t => {
  const db=database(t);
  const catalog=new CatalogService({db,url:'https://example.invalid/menu.csv'});
  catalog.sync=()=>{throw new Error('Unexpected sync');};
  await catalog.init();
  assert.equal((await catalog.getMenus()).filter(m=>m.active).length,34);
});

test('forecast refuses incomplete or sparse history; weekly baseline only when backtest wins', () => {
  const incomplete=Array.from({length:100},(_,i)=>({day:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),orders:i%7===0?5:0}));
  assert.equal(buildForecast(incomplete,{historyComplete:false}).available,false);
  assert.equal(buildForecast(incomplete).available,false);
  const regular=Array.from({length:120},(_,i)=>({day:new Date(Date.UTC(2026,0,1+i)).toISOString().slice(0,10),orders:[3,4,5,4,6,8,7][i%7]}));
  const forecast=buildForecast(regular);
  assert.equal(forecast.available,true);
  assert.equal(forecast.predictions.length,7);
  assert.equal(forecast.predictions[0].orders,regular.at(-7).orders);
});
