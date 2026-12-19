import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { API } from '../api/client.js';

export function useWhatsAppRealtime(onUpdate) {
  useEffect(() => {
    const baseUrl = API.replace(/\/api\/v1\/?$/, '');
    const socket = io(`${baseUrl}/wa-panel`, {
      transports: ['websocket', 'polling'],
    });
    const notify = (payload) => onUpdate?.(payload);
    socket.on('connect', () => onUpdate?.({ type: 'connect' }));
    socket.on('whatsapp:message-received', notify);
    socket.on('whatsapp:conversation-updated', notify);
    return () => socket.disconnect();
  }, [onUpdate]);
}
