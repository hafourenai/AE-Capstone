import jwt from 'jsonwebtoken';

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
