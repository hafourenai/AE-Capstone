import express from 'express';
import { trackLimiter } from '../middleware/http.js';
import { getPublicTrackingRecord } from '../services/tracking.js';

export function createPublicRouter({ db, catalog }) {
  const router = express.Router();
  const rows = (sql, ...p) => db.prepare(sql).all(...p);

  router.get('/public/menu', async (_, res) => {
    const menus = await catalog.getMenus();
    res.json(menus.filter(menu => menu.active && menu.stock > 0).sort((a, b) => a.name.localeCompare(b.name)));
  });

  router.get('/public/branches', (_, res) => {
    res.json(rows('SELECT id,name,address,is_open FROM branches WHERE active=1 ORDER BY name'));
  });

  router.get('/public/payment-config', (_, res) => {
    const settings = Object.fromEntries(rows('SELECT key, value FROM business_settings WHERE key LIKE \'payment_%\'').map(row => [row.key, row.value]));
    let bankAccounts = [];
    try { bankAccounts = JSON.parse(settings.payment_bank_accounts || '[]'); } catch { bankAccounts = []; }
    res.json({ qrisImage: settings.payment_qris_image || '', qrisMerchant: settings.payment_qris_merchant || '', adminWhatsapp: settings.payment_admin_whatsapp || '', paymentInstructions: settings.payment_instructions || '', bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [] });
  });

  router.get('/public/info', (_, res) => {
    const settings = Object.fromEntries(rows("SELECT key, value FROM business_settings WHERE key IN ('business_name','phone','address','opening_hours','instagram','email','website')").map(row => [row.key, row.value]));
    res.json(Object.fromEntries(['business_name','phone','address','opening_hours','instagram','email','website'].map(key => [key, settings[key] || ''])));
  });

  router.get('/public/track/:reference', trackLimiter, (req, res) => {
    const result = getPublicTrackingRecord(db, req.params.reference, {
      token: req.query.t ?? req.query.token,
      phoneLast4: req.query.phoneLast4,
    });
    if (!result.ok) {
      return res.status(result.status).json({
        error: result.error,
        message: result.message,
        type: result.type,
        referenceNumber: result.referenceNumber,
      });
    }
    res.json(result.payload);
  });

  return router;
}
