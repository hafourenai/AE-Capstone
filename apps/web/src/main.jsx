import { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';
// Keep the dashboard's CSS side effect between style.css and the theme imports.
import './components/ui/corbel-sales-dashboard';
import './components/ui/admin-theme.css';
import './components/ui/settings-theme.css';
import { parseCustomerRoute } from './utils/customerRoute.js';
import Customer from './pages/Customer.jsx';
import Admin from './pages/Admin.jsx';

function App() {
  const adminPage = window.location.hostname.startsWith('admin.') || window.location.pathname.startsWith('/admin');
  const initialRoute = useMemo(
    () => (adminPage ? { mode: 'home', reference: '', token: '' } : parseCustomerRoute()),
    [adminPage]
  );
  const [mode, setMode] = useState(initialRoute.mode);
  const [trackRoute, setTrackRoute] = useState({
    reference: initialRoute.reference,
    token: initialRoute.token,
  });

  useEffect(() => {
    if (adminPage) return undefined;
    const onPopState = () => {
      const parsed = parseCustomerRoute();
      setMode(parsed.mode);
      setTrackRoute({ reference: parsed.reference, token: parsed.token });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [adminPage]);

  const syncTrackHistory = useCallback((reference = '', token = '', replace = false) => {
    const cleanRef = String(reference || '').trim().toUpperCase();
    const cleanToken = String(token || '').trim();
    const url = cleanRef
      ? `/lacak/${encodeURIComponent(cleanRef)}${cleanToken ? `?t=${encodeURIComponent(cleanToken)}` : ''}`
      : '/lacak';
    if (`${window.location.pathname}${window.location.search}` !== url) {
      if (replace) window.history.replaceState(null, '', url);
      else window.history.pushState(null, '', url);
    }
    setTrackRoute({ reference: cleanRef, token: cleanToken });
  }, []);

  const openTrack = useCallback((reference = '', token = '') => {
    setMode('track');
    syncTrackHistory(reference, token, false);
  }, [syncTrackHistory]);

  const setCustomerMode = useCallback((nextMode) => {
    setMode(nextMode);
    if (nextMode !== 'track' && window.location.pathname.startsWith('/lacak')) {
      window.history.pushState(null, '', '/');
      setTrackRoute({ reference: '', token: '' });
    }
  }, []);

  return (
    <main className={adminPage ? 'admin-main' : 'customer-main'}>
      {adminPage ? (
        <Admin />
      ) : (
        <Customer
          mode={mode}
          setMode={setCustomerMode}
          trackRoute={trackRoute}
          onOpenTrack={openTrack}
          onSyncTrack={syncTrackHistory}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
