import express from 'express';
import jwt from 'jsonwebtoken';
import { loginLimiter } from '../middleware/http.js';

export function createSystemRouter({ env }) {
  const router = express.Router();

  router.get('/', (_, res) => res.json({ name: 'Sambal Joelid API', status: 'running', version: '1.0.0', health: '/health' }));
  router.get('/health', (_, res) => res.json({ ok: true }));
  router.post('/auth/login', loginLimiter, (req, res) => {
    if (req.body?.email !== env.email || req.body?.password !== env.password) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Email atau kata sandi tidak tepat.' });
    }
    res.json({ token: jwt.sign({ role: 'ADMIN', email: env.email }, env.jwtSecret, { expiresIn: '8h' }) });
  });

  return router;
}
