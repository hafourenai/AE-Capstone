import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';

test('customer home renders its hero, catalog and tracking access without crashing', async () => {
  const server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  });
  try {
    const { default: Customer } = await server.ssrLoadModule('/src/pages/Customer.jsx');
    const html = renderToString(createElement(Customer, {
      mode: 'home',
      trackRoute: { reference: '', token: '' },
      setMode: () => {},
      onOpenTrack: () => {},
      onSyncTrack: () => {},
    }));
    assert.match(html, /Yang pedas/);
    assert.match(html, /Pilih yang bikin nagih/);
    assert.match(html, /Lacak Pesanan/);
  } finally {
    await server.close();
  }
});
