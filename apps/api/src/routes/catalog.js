import express from 'express';
import { z } from 'zod';
import { validate } from '../middleware/validate.js';

const menuCreateInput = z.object({
  id: z.string().trim().max(50).optional(),
  name: z.string().trim().min(2).max(100),
  category: z.string().trim().min(1).max(50).optional().default('Lainnya'),
  price: z.number().int().min(0),
  stock: z.number().int().min(0).optional().default(999),
  active: z.boolean().optional().default(true),
  description: z.string().trim().max(500).optional().default(''),
  image_url: z.string().trim().max(500).optional().default(''),
  aliases: z.array(z.string().trim()).optional().default([]),
});

const menuUpdateInput = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  category: z.string().trim().min(1).max(50).optional(),
  price: z.number().int().min(0).optional(),
  stock: z.number().int().min(0).optional(),
  active: z.boolean().optional(),
  description: z.string().trim().max(500).optional(),
  image_url: z.string().trim().max(500).optional(),
  aliases: z.array(z.string().trim()).optional(),
});

export function createCatalogRouter({ catalog, menuMatcher }) {
  const router = express.Router();

  router.get('/admin/menus', async (_, res) => res.json(await catalog.getMenus()));
  router.get('/admin/menu-categories', (_, res) => res.json(catalog.getCategories()));

  router.post('/admin/menus', validate(menuCreateInput), (req, res) => {
    try {
      const menu = catalog.createMenu(req.body);
      menuMatcher.invalidate();
      res.status(201).json(menu);
    } catch (error) {
      res.status(400).json({ error: 'CREATE_MENU_FAILED', message: error.message });
    }
  });

  router.put('/admin/menus/:id', validate(menuUpdateInput), (req, res) => {
    try {
      const updated = catalog.updateMenu(req.params.id, req.body);
      if (!updated) return res.status(404).json({ error: 'MENU_NOT_FOUND', message: 'Menu tidak ditemukan' });
      menuMatcher.invalidate();
      res.json(updated);
    } catch (error) {
      res.status(400).json({ error: 'UPDATE_MENU_FAILED', message: error.message });
    }
  });

  router.delete('/admin/menus/:id', (req, res) => {
    try {
      const success = catalog.deleteMenu(req.params.id);
      if (!success) return res.status(404).json({ error: 'MENU_NOT_FOUND', message: 'Menu tidak ditemukan' });
      menuMatcher.invalidate();
      res.json({ ok: true, deleted: true });
    } catch (error) {
      res.status(400).json({ error: 'DELETE_MENU_FAILED', message: error.message });
    }
  });

  router.get('/admin/menu-sync-status', (_, res) => res.json(catalog.getStatus()));
  router.post('/admin/menu-sync', async (_, res) => {
    res.json({ changed: false, status: catalog.getStatus(), message: 'Katalog kini dikelola langsung dari database.' });
  });

  return router;
}
