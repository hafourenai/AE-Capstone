import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { API } from '../api/client.js';

export function useTrackingRealtime(data, activeAuth, setLiveConnected, setData) {
  useEffect(() => {
    if (!data?.referenceNumber) {
      setLiveConnected(false);
      return undefined;
    }
    const baseUrl = API.replace(/\/api\/v1\/?$/, '');
    const socket = io(`${baseUrl}/track`, {
      auth: {
        reference: data.referenceNumber,
        t: activeAuth.token || undefined,
        phoneLast4: activeAuth.phoneLast4 || undefined,
      },
    });
    socket.on('connect', () => setLiveConnected(true));
    socket.on('disconnect', () => setLiveConnected(false));
    socket.on('connect_error', () => setLiveConnected(false));
    socket.on('track:updated', (payload) => {
      if (payload?.referenceNumber === data.referenceNumber) {
        setData(payload);
      }
    });
    return () => {
      socket.disconnect();
      setLiveConnected(false);
    };
  }, [data?.referenceNumber, activeAuth.token, activeAuth.phoneLast4]);
}
