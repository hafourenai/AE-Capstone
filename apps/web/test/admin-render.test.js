import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';

let server;
let WhatsAppPanel;

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  });
  ({ default: WhatsAppPanel } = await server.ssrLoadModule('/src/pages/WhatsAppPanel.jsx'));
});

after(async () => {
  await server?.close();
});

test('standalone WhatsApp panel renders without login password or sidebar', () => {
  const html = renderToString(createElement(WhatsAppPanel));
  assert.match(html, /WhatsApp/);
  assert.match(html, /Cari nama atau nomor/);
  assert.match(html, /Pilih percakapan/);
  assert.match(html, /Semua/);
  assert.match(html, /Perlu dibalas/);
  assert.match(html, /Selesai/);
  assert.doesNotMatch(html, /type="password"/);
  assert.doesNotMatch(html, /admin-sidebar/);
});

test('main entry renders WhatsAppPanel directly without legacy admin sidebar', () => {
  const mainSource = fs.readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.match(mainSource, /WhatsAppPanel/);
  assert.doesNotMatch(mainSource, /AdminSession/);
  assert.doesNotMatch(mainSource, /Customer/);
});
