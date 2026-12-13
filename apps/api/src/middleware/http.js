import helmet from 'helmet';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';

export function setupHTTPMiddleware(app, origins) {
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: origins }));
  app.use(express.json({ limit: '32kb', verify: (req, _res, buffer) => { req.rawBody = buffer; } }));
}

export const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

export const trackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: 'Terlalu banyak permintaan pelacakan. Silakan coba lagi beberapa saat lagi.' },
});

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
});
