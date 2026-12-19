import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import { loginLimiter } from '../middleware/http.js';

function passwordsMatch(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string') return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function createSystemRouter({ env }) {
  const router = express.Router();

  router.get('/', (_, res) => res.json({ name: 'Sambal Joelid API', status: 'running', version: '1.0.0', health: '/health' }));
  router.get('/health', (_, res) => res.json({ ok: true }));
  router.post('/auth/login', loginLimiter, (req, res) => {
    if (!passwordsMatch(req.body?.password, env.password)) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Kata sandi tidak tepat.' });
    }
    res.json({ token: jwt.sign({ role: 'ADMIN' }, env.jwtSecret, { expiresIn: '8h' }) });
  });

  return router;
}
