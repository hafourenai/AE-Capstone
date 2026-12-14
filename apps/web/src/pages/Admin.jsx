import { useCallback, useEffect, useRef, useState } from 'react';
import { request } from '../api/client.js';
import AdminSession from './AdminSession.jsx';
import { useAdminTheme } from '../hooks/useAdminTheme.js';

export default function Admin() {
  const [token, setToken] = useState(() => localStorage.getItem('token') || '');
  const [error, setError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);
  const loginAttempt = useRef(0);
  const [themeMode, setThemeMode] = useState(() => {
    const stored = localStorage.getItem('admin-theme');
    return ['light', 'dark', 'system'].includes(stored) ? stored : 'system';
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  useAdminTheme(themeMode, setSystemDark);
  const effectiveTheme = themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;

  const logout = useCallback(() => {
    const storedTheme = localStorage.getItem('admin-theme');
    setThemeMode(['light', 'dark', 'system'].includes(storedTheme) ? storedTheme : 'system');
    loginAttempt.current += 1;
    localStorage.removeItem('token');
    setToken('');
    setError('');
    setLoggingIn(false);
  }, []);

  useEffect(() => {
    const syncSession = (event) => {
      if (event.key !== 'token' && event.key !== null) return;
      loginAttempt.current += 1;
      setToken(localStorage.getItem('token') || '');
      setError('');
      setLoggingIn(false);
    };
    window.addEventListener('storage', syncSession);
    return () => window.removeEventListener('storage', syncSession);
  }, []);

  if (token) return <AdminSession key={token} token={token} onLogout={logout} />;

  const login = async (event) => {
    event.preventDefault();
    if (loggingIn) return;
    const attempt = ++loginAttempt.current;
    const form = new FormData(event.currentTarget);
    setLoggingIn(true);
    setError('');
    try {
      const { token: nextToken } = await request('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: form.get('email'), password: form.get('password') }),
      });
      if (attempt !== loginAttempt.current) return;
      localStorage.setItem('token', nextToken);
      setToken(nextToken);
    } catch (loginError) {
      if (attempt === loginAttempt.current) setError(loginError.message);
    } finally {
      if (attempt === loginAttempt.current) setLoggingIn(false);
    }
  };

  return (
    <div className="admin-auth" data-theme={effectiveTheme} data-theme-mode={themeMode}>
    <section className="login">
      <img className="login-brand-art" src="/logo_main.png" alt="Logo Sambal Joelid" />
      <p className="eyebrow">RUANG OPERASIONAL</p>
      <h2>Masuk sebagai Admin</h2>
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={login}>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Kata sandi<input name="password" type="password" required autoComplete="current-password" /></label>
        <button disabled={loggingIn}>{loggingIn ? 'Memproses…' : 'Masuk →'}</button>
      </form>
    </section>
    </div>
  );
}
