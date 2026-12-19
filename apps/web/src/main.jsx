import { createRoot } from 'react-dom/client';
import './style.css';
// Keep the dashboard's CSS side effect between style.css and the theme imports.
import './components/ui/corbel-sales-dashboard';
import './components/ui/admin-theme.css';
import './components/ui/settings-theme.css';
import Admin from './pages/Admin.jsx';

function App() {
  return (
    <main className="admin-main">
      <Admin />
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
