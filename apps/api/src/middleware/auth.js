import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

function timingSafeMatch(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || !input || !expected) return false;
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function normalizeOrigin(value) {
  return String(value || '').trim().replace(/\/+$/, '').toLowerCase();
}

export function isOriginAllowed(originHeader, refererHeader, allowedOrigins = []) {
  const allowed = allowedOrigins.map(normalizeOrigin).filter(Boolean);
  if (originHeader) {
    return allowed.includes(normalizeOrigin(originHeader));
  }
  if (refererHeader) {
    try {
      const refOrigin = normalizeOrigin(new URL(refererHeader).origin);
      return allowed.includes(refOrigin);
    } catch {
      return false;
    }
  }
  return false;
}

export function auth(jwtSecret) {
  return (req, res, next) => {
    try {
      req.admin = jwt.verify(req.headers.authorization?.replace('Bearer ', ''), jwtSecret);
      next();
    } catch {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Autentikasi admin diperlukan.' });
    }
  };
}

export function panelOriginGuard(allowedOrigins, jwtSecret) {
  return (req, res, next) => {
    // Allow requests carrying a valid admin Bearer JWT (e.g., server-side or legacy clients).
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        req.admin = jwt.verify(authHeader.replace('Bearer ', ''), jwtSecret);
        return next();
      } catch {
        // Fall through to origin verification.
      }
    }

    const origin = req.headers.origin;
    const referer = req.headers.referer;
    if (origin || referer) {
      if (isOriginAllowed(origin, referer, allowedOrigins)) return next();
      return res.status(403).json({ error: 'FORBIDDEN_ORIGIN', message: 'Akses ditolak untuk origin ini.' });
    }

    // In production, block anonymous requests without an allowed Origin/Referer or JWT.
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({ error: 'FORBIDDEN_ORIGIN', message: 'Origin yang diizinkan diperlukan.' });
    }
    return next();
  };
}

export function fsIntegrationAuth({ fsIntegrationId, fsIntegrationKey }) {
  return (req, res, next) => {
    const id = String(req.headers['x-integration-id'] || '').trim();
    const key = String(req.headers['x-integration-key'] || '').trim();
    if (!timingSafeMatch(id, fsIntegrationId) || !timingSafeMatch(key, fsIntegrationKey)) {
      return res.status(401).json({
        error: 'INVALID_INTEGRATION_CREDENTIALS',
        message: 'ID atau kunci integrasi FS tidak valid.',
      });
    }
    next();
  };
}

export function socketAuth(jwtSecret) {
  return (socket, next) => {
    try {
      socket.admin = jwt.verify(socket.handshake.auth?.token, jwtSecret);
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  };
}

export function panelSocketOriginGuard(allowedOrigins) {
  return (socket, next) => {
    const origin = socket.handshake.headers?.origin;
    const referer = socket.handshake.headers?.referer;
    if (origin || referer) {
      if (isOriginAllowed(origin, referer, allowedOrigins)) return next();
      return next(new Error('forbidden_origin'));
    }
    if (process.env.NODE_ENV === 'production') {
      return next(new Error('forbidden_origin'));
    }
    next();
  };
}
