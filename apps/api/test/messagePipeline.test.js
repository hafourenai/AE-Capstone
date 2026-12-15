import assert from 'node:assert/strict';
import test from 'node:test';
import { openDatabase } from '../src/database.js';
import { createMessagePipeline } from '../src/routes/integrations.js';
import { TemplateStore } from '../src/templates.js';
import { StateStore } from '../src/state.js';
import { MessageLogger } from '../src/logger.js';

function setup(t, handle = async () => ({ reply: 'Halo kak!', layer: 'rules', intent: 'sapaan' })) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  const sent = [], events = [], errors = [];
  const waha = {
    startTyping: async () => {}, stopTyping: async () => {},
    sendMessage: async (chatId, text) => { sent.push({ chatId, text }); },
  };
  const pipeline = createMessagePipeline({
    db, waha, io: { to: () => ({ emit: (name, payload) => events.push({ name, payload }) }) },
    bot: { handle }, stateStore: new StateStore(db), templates: new TemplateStore(db),
    messageLogger: new MessageLogger(db), messageRateBuckets: new Map(),
    env: { whatsappDebounceMs: 0, replyDelayMinMs: 0, replyDelayMaxMs: 0, whatsappRateWindowMs: 60_000, whatsappRateMax: 8 },
  });
  pipeline.logger = { error: message => errors.push(message) };
  const ingest = (payload = {}) => pipeline.ingest({
    event: 'message', session: 'test',
    payload: { id: 'message-1', from: '628123456789@c.us', body: 'halo', fromMe: false, ...payload },
  }, 'test');
  return { db, pipeline, ingest, sent, events, errors, waha };
}

test('message pipeline stores incoming text and sends the bot reply', async (t) => {
  const { db, pipeline, ingest, sent, errors } = setup(t);
  assert.equal(ingest(), 'queued');
  await pipeline.idle();
  assert.deepEqual(errors, []);
  assert.deepEqual(db.prepare('SELECT direction, content FROM whatsapp_messages ORDER BY id').all(), [
    { direction: 'INBOUND', content: 'halo' }, { direction: 'OUTBOUND', content: 'Halo kak!' },
  ]);
  assert.deepEqual(sent, [{ chatId: '628123456789@c.us', text: 'Halo kak!' }]);
  assert.equal(ingest(), 'duplicate');
  await pipeline.idle();
  assert.equal(sent.length, 1);
});

test('incoming messages notify admins before bot processing, even without a reply', async (t) => {
  let observedEvents;
  const fixture = setup(t, async () => {
    observedEvents = [...fixture.events];
    return null;
  });
  fixture.ingest();
  await fixture.pipeline.idle();
  assert.deepEqual(fixture.errors, []);
  assert.ok(observedEvents.some(event => event.name === 'whatsapp:message-received' && event.payload.sender === 'CUSTOMER'));
  assert.equal(fixture.sent.length, 0);
  assert.equal(fixture.db.prepare('SELECT COUNT(*) AS count FROM whatsapp_messages').get().count, 1);
});

test('media handoff notifies admins even if sending the acknowledgement fails', async (t) => {
  const fixture = setup(t);
  fixture.waha.sendMessage = async () => { throw new Error('WAHA unavailable'); };
  assert.equal(fixture.ingest({ hasMedia: true, body: '' }), 'unsupported');
  await fixture.pipeline.idle();
  const conversation = fixture.db.prepare('SELECT id, state FROM whatsapp_conversations').get();
  assert.equal(conversation.state, 'WAITING_ADMIN');
  assert.ok(fixture.events.some(event => event.name === 'whatsapp:conversation-updated' && event.payload.state === 'WAITING_ADMIN'));
  assert.ok(fixture.events.some(event => event.name === 'whatsapp:message-received' && event.payload.sender === 'CUSTOMER'));
  assert.equal(fixture.errors.length, 1);
});

test('text handoff notifies admins before a failing outbound send', async (t) => {
  const fixture = setup(t, async ({ conversationId }) => {
    new StateStore(fixture.db).setHandoff(conversationId);
    return { reply: 'Staf akan membantu.', handoff: true, layer: 'fallback' };
  });
  fixture.waha.sendMessage = async () => { throw new Error('WAHA unavailable'); };
  fixture.ingest();
  await fixture.pipeline.idle();
  assert.ok(fixture.events.some(event => event.name === 'whatsapp:conversation-updated' && event.payload.state === 'WAITING_ADMIN'));
  assert.equal(fixture.errors.length, 1);
});
