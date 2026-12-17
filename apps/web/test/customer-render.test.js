import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';

let server;
let Customer;
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  });
  ({ default: Customer } = await server.ssrLoadModule('/src/pages/Customer.jsx'));
});
after(async () => { await server?.close(); });

function renderCustomer(mode) {
  return renderToString(createElement(Customer, {
    mode,
    trackRoute: { reference: '', token: '' },
    setMode: () => {},
    onOpenTrack: () => {},
    onSyncTrack: () => {},
  }));
}

test('customer home shows three clear service choices without a checkout catalog', () => {
  const html = renderCustomer('home');
  assert.match(html, /Yang pedas/);
  assert.match(html, /Pesan makanan/);
  assert.match(html, /Sampaikan keluhan/);
  assert.match(html, /Lacak Pesanan/);
  assert.doesNotMatch(html, /cj-catalog-card/);
});

test('order form requires recipient details and confirms an active WhatsApp number', () => {
  // Before mount there are no registered browser fields to inspect for validity.
  globalThis.document = { getElementById: () => null };
  try {
    const html = renderCustomer('order');
    assert.match(html, /Nama Anda/);
    assert.match(html, /Nomor WhatsApp/);
    assert.match(html, /Alamat lengkap/);
    assert.match(html, /Gunakan lokasi terkini/);
    assert.match(html, /nomor WhatsApp asli/);
    assert.match(html, /type="checkbox"[^>]*required/);
    assert.match(html, /Kirim pesanan/);
    assert.doesNotMatch(html, /cj-menu-art/);
  } finally {
    delete globalThis.document;
  }
});

test('menu with image_url renders a photo in With-Photo Mode', async () => {
  const { default: MenuCard } = await server.ssrLoadModule('/src/components/customer/MenuCard.jsx');
  const html = renderToString(createElement(MenuCard, {
    menu: { id: 'ayam', name: 'Ayam bakar', price: 25000, image_url: 'https://example.com/ayam.jpg' },
    quantity: 0,
    onQuantityChange: () => {},
  }));
  assert.match(html, /class="cj-menu-photo"/);
  assert.match(html, /<img[^>]+src="https:\/\/example\.com\/ayam\.jpg"/);
  assert.match(html, /alt="Ayam bakar"/);
});

test('selected menu has an optional per-item note and no image or artwork placeholder', async () => {
  const { default: MenuCard } = await server.ssrLoadModule('/src/components/customer/MenuCard.jsx');
  const html = renderToString(createElement(MenuCard, {
    menu: { id: 'ayam', name: 'Ayam bakar', price: 25000 },
    quantity: 2,
    onQuantityChange: () => {},
    note: 'Sambal dipisah',
    onNoteChange: () => {},
  }));
  assert.match(html, /Catatan menu \(opsional\)/);
  assert.match(html, /Sambal dipisah/);
  assert.doesNotMatch(html, /<img|cj-menu-art/);
  assert.doesNotMatch(html, /<textarea[^>]*required/);
});
