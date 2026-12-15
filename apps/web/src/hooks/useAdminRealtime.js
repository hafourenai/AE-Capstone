import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { API, request } from '../api/client.js';

export function useAdminRealtime(token, load, openDetailRef, setDetail, onUnauthorized) {
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!token) return;
    const socket = io(API.replace('/api/v1', ''), { auth: { token } });
    socket.on('connect', () => { setConnected(true); load(); });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', error => {
      setConnected(false);
      if (error.message === 'unauthorized') onUnauthorized?.();
    });
    const handleEvent = (ev) => (payload) => {
      load();
      const active = openDetailRef.current;
      if (
        (ev === 'order:updated' && active.kind === 'orders' && Number(payload?.id) === Number(active.id)) ||
        (ev === 'complaint:updated' && active.kind === 'complaints' && Number(payload?.id) === Number(active.id)) ||
        (ev.startsWith('whatsapp:') && active.kind === 'whatsapp' && Number(payload?.conversationId) === Number(active.id))
      ) {
        request(active.kind === 'whatsapp' ? `/admin/whatsapp/conversations/${active.id}` : `/admin/${active.kind}/${active.id}`, { headers: { Authorization: `Bearer ${token}` } })
          .then((fresh) => {
            if (openDetailRef.current.kind === active.kind && openDetailRef.current.id === fresh.id) setDetail(fresh);
          })
          .catch(() => {});
      }
    };
    ['order:new', 'order:updated', 'complaint:new', 'complaint:updated',
      'whatsapp:conversation-updated', 'whatsapp:message-received'].forEach(ev => socket.on(ev, handleEvent(ev)));
    return () => { socket.disconnect(); setConnected(false); };
  }, [token, load, onUnauthorized]);
  return connected;
}
