import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

function setup(args) {
  const handlers = new Map();
  let connectedUrl = '';
  let cleanup;
  let disconnected = false;
  const socket = {
    on: (event, handler) => { handlers.set(event, handler); },
    disconnect: () => { disconnected = true; },
  };
  const context = {
    useEffect: (effect) => { cleanup = effect(); },
    io: (url) => { connectedUrl = url; return socket; },
    API: 'https://api.example.test/api/v1',
  };
  const source = fs.readFileSync(new URL('../src/hooks/useWhatsAppRealtime.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '')
    .replace('export function useWhatsAppRealtime', 'function useWhatsAppRealtime');
  vm.runInNewContext(`${source}\nglobalThis.hook = useWhatsAppRealtime;`, context);
  context.hook(...args);
  return {
    connectedUrl: () => connectedUrl,
    fire: (event, payload) => handlers.get(event)?.(payload),
    cleanup: () => cleanup?.(),
    isDisconnected: () => disconnected,
  };
}

test('useWhatsAppRealtime connects to /wa-panel namespace and forwards updates', () => {
  const received = [];
  const fixture = setup([(payload) => received.push(payload)]);
  assert.equal(fixture.connectedUrl(), 'https://api.example.test/wa-panel');

  fixture.fire('connect');
  assert.equal(received.at(-1).type, 'connect');

  fixture.fire('whatsapp:message-received', { conversationId: 42, sender: 'CUSTOMER' });
  assert.equal(received.at(-1).conversationId, 42);
  assert.equal(received.at(-1).sender, 'CUSTOMER');

  fixture.fire('whatsapp:conversation-updated', { conversationId: 42, state: 'ADMIN_ACTIVE' });
  assert.equal(received.at(-1).conversationId, 42);
  assert.equal(received.at(-1).state, 'ADMIN_ACTIVE');

  fixture.cleanup();
  assert.equal(fixture.isDisconnected(), true);
});
