import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { publicLimiter } from '../middleware/http.js';
import { orderTransitions, complaintTransitions } from '../database.js';
import { formatRupiah } from '../templates.js';
import {
  applyStatusUpdate,
  buildPublicTrackingPayload,
  buildTrackingUrl,
  dispatchWhatsAppNotification,
  ensureTrackingToken,
  formatTrackLinkSection,
  generateTrackingToken,
  getStatusHistory,
} from '../services/tracking.js';

const phone = z.string().trim().regex(/^\+?[0-9]{8,16}$/, 'Nomor WhatsApp tidak valid');
const orderInput = z.object({
  customerName: z.string().trim().min(2).max(100),
  customerPhone: phone,
  branchId: z.string().min(1),
  notes: z.string().trim().max(500).optional(),
  items: z.array(z.object({ menuId: z.string().min(1), quantity: z.number().int().min(1).max(99) })).min(1).max(20),
  paymentMethod: z.enum(['COD', 'QRIS', 'TRANSFER']).optional().default('COD'),
});

const complaintInput = z.object({
  customerName: z.string().trim().min(2).max(100),
  customerPhone: phone,
  branchId: z.string().optional(),
  category: z.enum(['KUALITAS_MAKANAN','PELAYANAN','KEBERSIHAN','PESANAN','LAINNYA']).optional(),
  description: z.string().trim().min(10).max(2000),
});

const orderStatusInput = z.object({
  status: z.enum(['NEW', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'CANCELLED']),
  note: z.string().trim().max(500).optional().nullable(),
  notifyCustomer: z.boolean().optional().default(true),
});

const complaintStatusInput = z.object({
  status: z.enum(['NEW', 'IN_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
  note: z.string().trim().max(500).optional().nullable(),
  notifyCustomer: z.boolean().optional().default(true),
});

function ref(prefix) {
  return `${prefix}-${new Date().toISOString().slice(0,10).replaceAll('-','')}-${crypto.randomUUID().slice(0,8).toUpperCase()}`;
}

function listRoute(table, db) {
  const rows = (sql, ...p) => db.prepare(sql).all(...p);
  return (req, res) => {
    const { q = '', status = '', branchId = '', page = '1' } = req.query;
    const offset = (Math.max(1, Number(page)) - 1) * 20;
    const where = [`(reference_number LIKE @q OR customer_name LIKE @q)`];
    const params = { q: `%${q}%`, limit: 20, offset };
    if (status) { where.push('status=@status'); params.status = status; }
    if (branchId) { where.push('branch_id=@branchId'); params.branchId = branchId; }
    const clause = where.join(' AND ');
    const data = rows(`SELECT t.*, b.name AS branch_name FROM ${table} t LEFT JOIN branches b ON b.id=t.branch_id WHERE ${clause} ORDER BY t.created_at DESC, t.id DESC LIMIT @limit OFFSET @offset`, params);
    const total = db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${clause}`).get(params).count;
    res.json({ data, total, page: Number(page) });
  };
}

async function updateStatus(kind, table, transitions, event, req, res, deps) {
  try {
    const result = await applyStatusUpdate({
      db: deps.db,
      waha: deps.waha,
      io: deps.io,
      trackNs: deps.trackNs,
      templates: deps.templates,
      publicWebUrl: deps.publicWebUrl,
      kind,
      table,
      transitions,
      event,
      id: req.params.id,
      status: req.body.status,
      note: req.body.note,
      notifyCustomer: req.body.notifyCustomer,
    });
    if (!result.body) return res.sendStatus(result.httpStatus);
    res.status(result.httpStatus).json(result.body);
  } catch (error) {
    console.error('[Status Update Error]', error);
    res.status(500).json({ error: 'STATUS_UPDATE_FAILED', message: 'Gagal memperbarui status.' });
  }
}

export function createRecordsRouter({ db, waha, io, trackNs, templates, publicWebUrl }) {
  const router = express.Router();
  const rows = (sql, ...p) => db.prepare(sql).all(...p);

  router.post('/public/orders', publicLimiter, validate(orderInput), (req, res) => {
    const create = db.transaction((input) => {
      const branch = db.prepare('SELECT id, name, is_open FROM branches WHERE id=? AND active=1').get(input.branchId);
      if (!branch) throw new Error('BRANCH_NOT_FOUND');
      if (!branch.is_open) {
        const err = new Error('BRANCH_CLOSED');
        err.branchName = branch.name;
        throw err;
      }
      const unique = [...new Map(input.items.map(i => [i.menuId, i])).values()];
      const menus = unique.map(i => ({ ...i, menu: db.prepare('SELECT id,name,price,stock FROM menus WHERE id=? AND active=1 AND stock>0').get(i.menuId) }));
      if (menus.some(i => !i.menu)) throw new Error('MENU_NOT_FOUND');
      if (menus.some(i => i.quantity > i.menu.stock)) throw new Error('INSUFFICIENT_STOCK');
      const total = menus.reduce((sum, i) => sum + i.menu.price * i.quantity, 0);
      const reference = ref('ORD');
      const trackingToken = generateTrackingToken();
      
      // Tentukan payment_status dan order status berdasarkan payment_method
      const paymentMethod = input.paymentMethod || 'COD';
      let paymentStatus, orderStatus;
      
      if (paymentMethod === 'COD') {
        paymentStatus = 'COD_UNPAID';
        orderStatus = 'CONFIRMED'; // COD langsung confirmed
      } else {
        // QRIS atau TRANSFER harus menunggu verifikasi admin
        paymentStatus = 'WAITING_PAYMENT';
        orderStatus = 'NEW';
      }
      
      const result = db.prepare(
        'INSERT INTO customer_orders(reference_number,customer_name,customer_phone,branch_id,notes,total_amount,status,source,tracking_token,payment_method,payment_status) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
      ).run(reference, input.customerName, input.customerPhone, input.branchId, input.notes || null, total, orderStatus, 'WEB', trackingToken, paymentMethod, paymentStatus);
      const orderId = result.lastInsertRowid;
      const add = db.prepare('INSERT INTO customer_order_items(order_id,menu_id,menu_name_snapshot,unit_price_snapshot,quantity,subtotal) VALUES (?,?,?,?,?,?)');
      menus.forEach(i => add.run(orderId, i.menu.id, i.menu.name, i.menu.price, i.quantity, i.menu.price * i.quantity));
      db.prepare(`INSERT INTO order_status_history(order_id, status, note, actor, created_at) VALUES (?, ?, NULL, 'CUSTOMER', CURRENT_TIMESTAMP)`).run(orderId, orderStatus);
      const trackingUrl = buildTrackingUrl(publicWebUrl, reference, trackingToken);
      return {
        order: { id: orderId, referenceNumber: reference, totalAmount: total, trackingToken, trackingUrl, paymentMethod, paymentStatus, status: orderStatus },
        branchName: branch.name,
        itemsData: menus.map(i => ({ menuId: i.menu.id, name: i.menu.name, menu_name_snapshot: i.menu.name, unitPrice: i.menu.price, unit_price_snapshot: i.menu.price, quantity: i.quantity, subtotal: i.menu.price * i.quantity })),
      };
    });
    try {
      const { order, branchName, itemsData } = create(req.body);
      io.to('admins').emit('order:new', { id: order.id, referenceNumber: order.referenceNumber, totalAmount: order.totalAmount, source: 'WEB', paymentMethod: order.paymentMethod, paymentStatus: order.paymentStatus });
      res.status(201).json({ ...order, branchName, items: itemsData });

      const notifyText = templates.render('notif_web_order_baru', {
        nama: req.body.customerName,
        referensi: order.referenceNumber,
        cabang: branchName,
        total: formatRupiah(order.totalAmount).replace(/^Rp/, 'Rp '),
        lacak_url: order.trackingUrl,
        lacak_section: formatTrackLinkSection(order.trackingUrl, templates),
      });
      dispatchWhatsAppNotification({
        db,
        waha,
        io,
        customerPhone: req.body.customerPhone,
        customerName: req.body.customerName,
        text: notifyText,
        timeoutMs: 5000,
      }).catch((err) => console.error('[Web Order WA Notify Error]', err.message));
    } catch (e) {
      const businessErrors = {
        BRANCH_CLOSED: `Cabang ${e.branchName || ''} saat ini sedang tutup. Silakan pilih cabang lain yang buka.`,
        BRANCH_NOT_FOUND: 'Cabang yang dipilih tidak ditemukan.',
        MENU_NOT_FOUND: 'Salah satu menu sudah tidak tersedia. Silakan muat ulang halaman.',
        INSUFFICIENT_STOCK: 'Stok menu tidak mencukupi untuk jumlah yang dipesan.',
      };
      const message = businessErrors[e.message];
      if (message) return res.status(422).json({ error: e.message, message });
      console.error('[Public Order Error]', e);
      res.status(500).json({ error: e.message, message: 'Pesanan tidak dapat diproses.' });
    }
  });

  router.post('/public/complaints', publicLimiter, validate(complaintInput), (req, res) => {
    const create = db.transaction((input) => {
      if (input.branchId && !db.prepare('SELECT 1 FROM branches WHERE id=? AND active=1').get(input.branchId)) {
        throw new Error('BRANCH_NOT_FOUND');
      }
      const reference = ref('CMP');
      const trackingToken = generateTrackingToken();
      const result = db.prepare(
        'INSERT INTO customer_complaints(reference_number,customer_name,customer_phone,branch_id,category,description,status,source,tracking_token) VALUES (?,?,?,?,?,?,?,?,?)'
      ).run(reference, input.customerName, input.customerPhone, input.branchId || null, input.category || null, input.description, 'NEW', 'WEB', trackingToken);
      const complaintId = result.lastInsertRowid;
      db.prepare("INSERT INTO complaint_status_history(complaint_id, status, note, actor, created_at) VALUES (?, 'NEW', NULL, 'CUSTOMER', CURRENT_TIMESTAMP)").run(complaintId);
      const trackingUrl = buildTrackingUrl(publicWebUrl, reference, trackingToken);
      return { id: complaintId, referenceNumber: reference, trackingToken, trackingUrl };
    });
    try {
      const complaint = create(req.body);
      io.to('admins').emit('complaint:new', { id: complaint.id, referenceNumber: complaint.referenceNumber, source: 'WEB' });
      res.status(201).json(complaint);
    } catch (e) {
      res.status(422).json({ error: e.message, message: 'Keluhan tidak dapat diproses.' });
    }
  });

  router.get('/admin/orders', listRoute('customer_orders', db));
  router.get('/admin/orders/:id', (req, res) => {
    const order = db.prepare("SELECT o.*, b.name AS branch_name, b.address AS branch_address, COALESCE(o.whatsapp_conversation_id, c.id) AS conversation_id FROM customer_orders o LEFT JOIN branches b ON b.id=o.branch_id LEFT JOIN whatsapp_conversations c ON o.source='WHATSAPP' AND c.phone=o.customer_phone WHERE o.id=?").get(req.params.id);
    if (!order) return res.sendStatus(404);
    const token = ensureTrackingToken(db, 'customer_orders', order.id, order.tracking_token);
    order.tracking_token = token;
    order.items = rows('SELECT * FROM customer_order_items WHERE order_id=?', order.id);
    order.history = getStatusHistory(db, 'order', order);
    order.allowedTransitions = orderTransitions[order.status] || [];
    order.trackingUrl = buildTrackingUrl(publicWebUrl, order.reference_number, token);
    res.json(order);
  });

  router.patch('/admin/orders/:id/status', validate(orderStatusInput), (req, res) => {
    updateStatus('order', 'customer_orders', orderTransitions, 'order:updated', req, res, { db, waha, io, trackNs, templates, publicWebUrl });
  });

  // Endpoint khusus untuk konfirmasi pembayaran manual (QRIS/Transfer)
  router.post('/admin/orders/:id/confirm-payment', (req, res) => {
    const confirmPayment = db.transaction((orderId) => {
      const order = db.prepare('SELECT id, reference_number, customer_name, customer_phone, branch_id, total_amount, status, payment_method, payment_status, tracking_token FROM customer_orders WHERE id=?').get(orderId);
      if (!order) throw new Error('ORDER_NOT_FOUND');
      if (order.payment_status !== 'WAITING_PAYMENT') {
        throw new Error('PAYMENT_ALREADY_PROCESSED');
      }
      if (order.payment_method === 'COD') {
        throw new Error('COD_NO_CONFIRMATION_NEEDED');
      }
      
      // Update payment status menjadi PAID dan order status menjadi PROCESSING
      db.prepare("UPDATE customer_orders SET payment_status='PAID', status='PROCESSING', paid_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(orderId);
      db.prepare("INSERT INTO order_status_history(order_id, status, note, actor, created_at) VALUES (?, 'PROCESSING', 'Pembayaran telah diverifikasi dan valid', 'ADMIN', CURRENT_TIMESTAMP)").run(orderId);
      
      const branch = db.prepare('SELECT name FROM branches WHERE id=?').get(order.branch_id);
      const trackingUrl = buildTrackingUrl(publicWebUrl, order.reference_number, order.tracking_token);
      
      return {
        order,
        branchName: branch?.name || '',
        trackingUrl,
      };
    });
    
    try {
      const { order, branchName, trackingUrl } = confirmPayment(req.params.id);
      
      // Emit real-time update ke admin dashboard
      io.to('admins').emit('order:updated', { id: order.id, referenceNumber: order.reference_number, paymentStatus: 'PAID', status: 'PROCESSING' });
      
      const updatedOrderRow = db.prepare(`
        SELECT o.*, b.name AS branch_name, b.address AS branch_address
        FROM customer_orders o LEFT JOIN branches b ON b.id = o.branch_id WHERE o.id = ?
      `).get(order.id);
      trackNs.to(`track:${order.reference_number.toUpperCase()}`).emit('track:updated', buildPublicTrackingPayload(db, 'order', updatedOrderRow));
      
      // Kirim notifikasi WA ke pelanggan
      const notifyText = templates.render('notif_pembayaran_terverifikasi', {
        nama: order.customer_name,
        referensi: order.reference_number,
        cabang: branchName,
        total: formatRupiah(order.total_amount).replace(/^Rp/, 'Rp '),
        lacak_url: trackingUrl,
        lacak_section: formatTrackLinkSection(trackingUrl, templates),
      });
      
      dispatchWhatsAppNotification({
        db,
        waha,
        io,
        customerPhone: order.customer_phone,
        customerName: order.customer_name,
        text: notifyText,
        timeoutMs: 5000,
      }).catch((err) => console.error('[Payment Confirm WA Notify Error]', err.message));
      
      res.json({ success: true, message: 'Pembayaran berhasil dikonfirmasi' });
    } catch (e) {
      let message = 'Gagal mengkonfirmasi pembayaran';
      let status = 500;
      
      if (e.message === 'ORDER_NOT_FOUND') {
        message = 'Pesanan tidak ditemukan';
        status = 404;
      } else if (e.message === 'PAYMENT_ALREADY_PROCESSED') {
        message = 'Pembayaran sudah diproses sebelumnya';
        status = 409;
      } else if (e.message === 'COD_NO_CONFIRMATION_NEEDED') {
        message = 'Pesanan COD tidak memerlukan konfirmasi pembayaran';
        status = 400;
      }
      
      res.status(status).json({ error: e.message, message });
    }
  });

  // Endpoint untuk tolak/batalkan pembayaran
  router.post('/admin/orders/:id/reject-payment', (req, res) => {
    const rejectPayment = db.transaction((orderId) => {
      const order = db.prepare('SELECT id, reference_number, payment_status FROM customer_orders WHERE id=?').get(orderId);
      if (!order) throw new Error('ORDER_NOT_FOUND');
      if (order.payment_status !== 'WAITING_PAYMENT') {
        throw new Error('PAYMENT_NOT_PENDING');
      }
      
      db.prepare("UPDATE customer_orders SET payment_status='REJECTED', status='CANCELLED', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(orderId);
      db.prepare("INSERT INTO order_status_history(order_id, status, note, actor, created_at) VALUES (?, 'CANCELLED', 'Bukti pembayaran tidak valid atau ditolak', 'ADMIN', CURRENT_TIMESTAMP)").run(orderId);
      
      return order;
    });
    
    try {
      const order = rejectPayment(req.params.id);
      io.to('admins').emit('order:updated', { id: order.id, referenceNumber: order.reference_number, paymentStatus: 'REJECTED', status: 'CANCELLED' });
      const updatedOrderRow = db.prepare(`
        SELECT o.*, b.name AS branch_name, b.address AS branch_address
        FROM customer_orders o LEFT JOIN branches b ON b.id = o.branch_id WHERE o.id = ?
      `).get(order.id);
      trackNs.to(`track:${order.reference_number.toUpperCase()}`).emit('track:updated', buildPublicTrackingPayload(db, 'order', updatedOrderRow));
      
      res.json({ success: true, message: 'Pembayaran ditolak' });
    } catch (e) {
      let message = 'Gagal menolak pembayaran';
      let status = 500;
      
      if (e.message === 'ORDER_NOT_FOUND') {
        message = 'Pesanan tidak ditemukan';
        status = 404;
      } else if (e.message === 'PAYMENT_NOT_PENDING') {
        message = 'Pembayaran tidak dalam status menunggu';
        status = 400;
      }
      
      res.status(status).json({ error: e.message, message });
    }
  });

  router.get('/admin/complaints', listRoute('customer_complaints', db));
  router.get('/admin/complaints/:id', (req, res) => {
    const item = db.prepare("SELECT x.*, b.name AS branch_name, b.address AS branch_address, COALESCE(x.whatsapp_conversation_id, c.id) AS conversation_id FROM customer_complaints x LEFT JOIN branches b ON b.id=x.branch_id LEFT JOIN whatsapp_conversations c ON x.source='WHATSAPP' AND c.phone=x.customer_phone WHERE x.id=?").get(req.params.id);
    if (!item) return res.sendStatus(404);
    const token = ensureTrackingToken(db, 'customer_complaints', item.id, item.tracking_token);
    item.tracking_token = token;
    item.history = getStatusHistory(db, 'complaint', item);
    item.allowedTransitions = complaintTransitions[item.status] || [];
    item.trackingUrl = buildTrackingUrl(publicWebUrl, item.reference_number, token);
    res.json(item);
  });

  router.patch('/admin/complaints/:id/status', validate(complaintStatusInput), (req, res) => {
    updateStatus('complaint', 'customer_complaints', complaintTransitions, 'complaint:updated', req, res, { db, waha, io, trackNs, templates, publicWebUrl });
  });

  router.patch('/admin/complaints/:id/notes', validate(z.object({ adminNotes: z.string().trim().max(2000).nullable() })), (req, res) => {
    const result = db.prepare("UPDATE customer_complaints SET admin_notes=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(req.body.adminNotes, req.params.id);
    if (!result.changes) return res.sendStatus(404);
    io.to('admins').emit('complaint:updated', { id: Number(req.params.id) });
    res.sendStatus(204);
  });

  return router;
}
