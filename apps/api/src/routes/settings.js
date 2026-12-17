import express from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';

const settingsInput = z.object({
  opening_hours: z.string().trim().max(300).optional(),
  address: z.string().trim().max(500).optional(),
  phone: z.string().trim().max(40).optional(),
  business_name: z.string().trim().max(120).optional(),
  instagram: z.string().trim().max(120).optional(),
  email: z.string().trim().max(254).optional(),
  website: z.string().trim().max(255).optional(),
});

export function createSettingsRouter({ db }) {
  const router = express.Router();
  const rows = (sql, ...p) => db.prepare(sql).all(...p);
  const paymentKeys = ['payment_qris_image', 'payment_qris_merchant', 'payment_admin_whatsapp', 'payment_instructions', 'payment_bank_accounts'];
  const getPaymentConfig = () => {
    const values = Object.fromEntries(rows('SELECT key, value FROM business_settings WHERE key IN (?,?,?,?,?)', ...paymentKeys).map(row => [row.key, row.value]));
    let bankAccounts = [];
    try { bankAccounts = JSON.parse(values.payment_bank_accounts || '[]'); } catch { bankAccounts = []; }
    return { qrisImage: values.payment_qris_image || '', qrisMerchant: values.payment_qris_merchant || '', adminWhatsapp: values.payment_admin_whatsapp || '', paymentInstructions: values.payment_instructions || '', bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [] };
  };
  const paymentInput = z.object({
    qrisImage: z.string().max(1_500_000).optional().default('').refine(value => !value || value.startsWith('/assets/') || /^https:\/\//i.test(value) || /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/]+=*$/.test(value), 'Format gambar QRIS tidak valid'),
    qrisMerchant: z.string().trim().max(120).optional().default(''),
    adminWhatsapp: z.string().regex(/^$|^62\d{8,15}$/, 'Nomor WhatsApp harus format 62xxx').optional().default(''),
    paymentInstructions: z.string().trim().max(500).optional().default(''),
    bankAccounts: z.array(z.object({ bankName: z.string().trim().min(1).max(60), accountNumber: z.string().trim().min(4).max(40), accountHolder: z.string().trim().min(2).max(120) })).max(10).optional().default([]),
  });

  router.get('/admin/settings/payment', (_, res) => res.json(getPaymentConfig()));

  router.put('/admin/settings/payment', validate(paymentInput), (req, res) => {
    const save = db.prepare('INSERT INTO business_settings(key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP');
    const config = req.body;
    db.transaction(() => {
      save.run('payment_qris_image', config.qrisImage);
      save.run('payment_qris_merchant', config.qrisMerchant);
      save.run('payment_admin_whatsapp', config.adminWhatsapp);
      save.run('payment_instructions', config.paymentInstructions);
      save.run('payment_bank_accounts', JSON.stringify(config.bankAccounts));
    })();
    res.json(getPaymentConfig());
  });

  router.get('/admin/settings', (_, res) => {
    res.json(Object.fromEntries(rows('SELECT key, value FROM business_settings').map(row => [row.key, row.value])));
  });

  router.put('/admin/settings', validate(settingsInput), (req, res) => {
    const save = db.prepare('INSERT INTO business_settings(key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP');
    db.transaction(() => {
      for (const [key, value] of Object.entries(req.body)) save.run(key, value);
    })();
    res.json(Object.fromEntries(rows('SELECT key, value FROM business_settings').map(row => [row.key, row.value])));
  });

  router.get('/admin/templates', (_, res) => {
    res.json(Object.fromEntries(rows('SELECT key, content FROM message_templates').map(row => [row.key, row.content])));
  });

  router.put('/admin/templates/:key', validate(z.object({ content: z.string().trim().min(1).max(2000) })), (req, res) => {
    const key = String(req.params.key);
    if (!/^[a-z0-9_]{2,40}$/.test(key)) return res.status(422).json({ error: 'INVALID_TEMPLATE_KEY' });
    db.prepare('INSERT INTO message_templates(key, content, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET content=excluded.content, updated_at=CURRENT_TIMESTAMP')
      .run(key, req.body.content);
    res.json({ key, content: req.body.content });
  });

  return router;
}
