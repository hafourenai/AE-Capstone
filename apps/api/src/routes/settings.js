import express from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';
import { DEFAULT_TEMPLATES } from '../templates.js';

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
    if (!Object.hasOwn(DEFAULT_TEMPLATES, key)) return res.status(404).json({ error: 'TEMPLATE_NOT_FOUND' });
    db.prepare('INSERT INTO message_templates(key, content, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET content=excluded.content, updated_at=CURRENT_TIMESTAMP')
      .run(key, req.body.content);
    res.json({ key, content: req.body.content });
  });

  return router;
}
