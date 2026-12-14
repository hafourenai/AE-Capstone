import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageCircle, Send, X } from 'lucide-react';
import { request } from '../api/client.js';
import { useWhatsAppRealtime } from '../hooks/useWhatsAppRealtime.js';

export default function WhatsAppChat({ token, conversationId, onClose }) {
  const [messages, setMessages] = useState([]);
  const [newMsg, setNewMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [convState, setConvState] = useState('AI_ACTIVE');
  const [error, setError] = useState('');
  const bottomRef = useRef(null);
  const textareaRef = useRef(null);

  const reload = useCallback(() => {
    request(`/admin/whatsapp/conversations/${conversationId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(conv => {
        setMessages(conv.messages || []);
        setConvState(conv.state);
      })
      .catch(e => setError(e.message));
  }, [conversationId, token]);

  useWhatsAppRealtime(conversationId, token, reload);

  // Auto-scroll ke bawah saat messages berubah
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const send = async (e) => {
    e.preventDefault();
    if (!newMsg.trim() || loading) return;
    setLoading(true);
    setError('');
    try {
      await request(`/admin/whatsapp/conversations/${conversationId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content: newMsg }),
      });
      setNewMsg('');
      reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  // Kirim dengan Enter, newline dengan Shift+Enter
  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send(e);
    }
  };

  const activateAI = async () => {
    const prev = convState;
    setConvState('AI_ACTIVE');
    try {
      await request(`/admin/whatsapp/conversations/${conversationId}/state`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ state: 'AI_ACTIVE' }),
      });
      setError('');
    } catch (e) {
      setConvState(prev);
      setError(e.message);
    }
  };

  return (
    <aside className="chat-screen">
      <header className="chat-header">
        <button onClick={onClose} aria-label="Tutup percakapan"><X size={18} /></button>
        <div className="chat-avatar"><MessageCircle size={19} /></div>
        <div>
          <b>Percakapan WhatsApp</b>
          <span>{convState.replaceAll('_', ' ').toLowerCase()}</span>
        </div>
        {convState !== 'AI_ACTIVE' && (
          <button className="resume-ai" type="button" onClick={activateAI}>Aktifkan AI</button>
        )}
      </header>

      {error && <p className="error" style={{ margin: '8px 12px 0' }}>{error}</p>}

      <div className="chat-messages">
        {messages.length === 0 && (
          <div style={{ textAlign: 'center', color: '#888', fontSize: '.72rem', padding: '40px 20px' }}>
            Belum ada pesan dalam percakapan ini.
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={`chat-line ${msg.sender_type === 'CUSTOMER' ? 'incoming' : 'outgoing'}`}>
            <div className="message-bubble">
              <small>{msg.sender_type === 'ADMIN' ? 'Admin' : msg.sender_type === 'AI' ? 'AI Sambal Joelid' : 'Pelanggan'}</small>
              <p>{msg.content}</p>
              <time>{new Date(msg.created_at).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}</time>
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <form className="chat-compose" onSubmit={send}>
        <textarea
          ref={textareaRef}
          value={newMsg}
          onChange={e => setNewMsg(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ketik balasan… (Enter untuk kirim, Shift+Enter untuk baris baru)"
          maxLength="2000"
          disabled={loading}
        />
        <button type="submit" disabled={loading || !newMsg.trim()} aria-label="Kirim pesan">
          <Send size={20} />
        </button>
      </form>
    </aside>
  );
}
