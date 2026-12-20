import { createRoot } from 'react-dom/client';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './styles/whatsapp-panel.css';
import WhatsAppPanel from './pages/WhatsAppPanel.jsx';

const isLocalDev =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
const canRenderPanel = isLocalDev || isInIframe;

function BlockedNotice() {
  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        padding: '24px',
        background: '#faf6ec',
        color: '#18231c',
        fontFamily: "'Public Sans', system-ui, sans-serif",
        textAlign: 'center',
      }}
    >
      <div
        style={{
          maxWidth: '420px',
          background: '#ffffff',
          border: '1px solid #e5e1d5',
          borderRadius: '14px',
          padding: '28px 24px',
        }}
      >
        <h1 style={{ margin: '0 0 8px', fontSize: '18px' }}>Akses Dibatasi</h1>
        <p style={{ margin: 0, fontSize: '13.5px', color: '#5c665f', lineHeight: 1.5 }}>
          Panel WhatsApp ini hanya dapat diakses melalui dashboard resmi{' '}
          <strong>sambal-joelid.vercel.app</strong>.
        </p>
      </div>
    </main>
  );
}

function App() {
  if (!canRenderPanel) return <BlockedNotice />;
  return (
    <main>
      <WhatsAppPanel />
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
