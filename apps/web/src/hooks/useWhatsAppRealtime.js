import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { API } from '../api/client.js';

export function useWhatsAppRealtime(conversationId, token, reload) {
  useEffect(() => {
    reload();
    const socket = io(API.replace('/api/v1', ''), { auth: { token } });
    socket.on('connect', reload);
    socket.on('whatsapp:message-received', event => {
      if (Number(event.conversationId) === Number(conversationId)) reload();
    });
    socket.on('whatsapp:conversation-updated', event => {
      if (Number(event.conversationId) === Number(conversationId)) reload();
    });
    return () => socket.disconnect();
  }, [conversationId, token, reload]);
}
