import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

// Run the actual hook effects with isolated React/socket adapters; no DOM or network needed.
function setup(name, args) {
  const handlers = new Map();
  const states = [];
  let cleanup, disconnected = false;
  const socket = {
    on: (event, handler) => { handlers.set(event, handler); },
    disconnect: () => { disconnected = true; },
  };
  const context = {
    useEffect: effect => { cleanup = effect(); },
    useState: initial => [initial, value => states.push(value)],
    io: () => socket, API: 'https://api.example.test/api/v1', request: async () => ({}),
  };
  const source = fs.readFileSync(new URL(`../src/hooks/${name}.js`, import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(`export function ${name}`, `function ${name}`);
  vm.runInNewContext(`${source}\nglobalThis.hook = ${name};`, context);
  context.hook(...args);
  return { fire: (event, payload) => handlers.get(event)?.(payload), states, cleanup: () => cleanup?.(), isDisconnected: () => disconnected };
}

test('admin realtime reloads after initial connection and reconnection', () => {
  let loads = 0;
  const fixture = setup('useAdminRealtime', ['token', () => loads++, { current: { kind: 'dashboard', id: null } }, () => {}]);
  fixture.fire('connect');
  assert.equal(loads, 1);
  fixture.fire('disconnect');
  fixture.fire('connect');
  assert.equal(loads, 2);
  fixture.cleanup();
  assert.equal(fixture.isDisconnected(), true);
});

test('admin realtime exposes connection loss and handles expired authentication', () => {
  let logouts = 0;
  const fixture = setup('useAdminRealtime', ['token', () => {}, { current: {} }, () => {}, () => logouts++]);
  fixture.fire('connect');
  assert.equal(fixture.states.at(-1), true);
  fixture.fire('disconnect');
  assert.equal(fixture.states.at(-1), false);
  fixture.fire('connect_error', new Error('unauthorized'));
  assert.equal(logouts, 1);
  fixture.cleanup();
});

test('WhatsApp chat reloads missed messages after reconnecting', () => {
  let loads = 0;
  const fixture = setup('useWhatsAppRealtime', [12, 'token', () => loads++]);
  assert.equal(loads, 1);
  fixture.fire('connect');
  assert.equal(loads, 2);
  fixture.fire('disconnect');
  fixture.fire('connect');
  assert.equal(loads, 3);
  fixture.fire('whatsapp:message-received', { conversationId: 99 });
  assert.equal(loads, 3);
  fixture.fire('whatsapp:message-received', { conversationId: 12 });
  assert.equal(loads, 4);
  fixture.cleanup();
  assert.equal(fixture.isDisconnected(), true);
});
