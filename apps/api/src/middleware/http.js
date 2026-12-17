import helmet from 'helmet';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';

export function setupHTTPMiddleware(app, origins) {
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(cors({ origin: origins }));
  // The payment PUT parser is mounted selectively at the API router before the default parser.
  app.use((req, res, next) => {
    if (req.method === 'PUT' && req.path === '/api/v1/admin/settings/payment') return next();
    express.json({ limit: '32kb', verify: (request, _response, buffer) => { request.rawBody = buffer; } })(req, res, next);
  });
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
