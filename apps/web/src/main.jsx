import { createRoot } from 'react-dom/client';
import '@fontsource/dm-mono/400.css';
import '@fontsource/dm-mono/500.css';
import './styles/whatsapp-panel.css';
import WhatsAppPanel from './pages/WhatsAppPanel.jsx';

function App() {
  return (
    <main>
      <WhatsAppPanel />
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
