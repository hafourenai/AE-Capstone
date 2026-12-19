import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import test, { after, before } from 'node:test';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { createServer } from 'vite';

let server;
let Admin;

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
  });
  ({ default: Admin } = await server.ssrLoadModule('/src/pages/Admin.jsx'));
});

after(async () => {
  await server?.close();
});

test('admin access view asks only for password without email field', (t) => {
  const prevLocalStorage = globalThis.localStorage;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;

  globalThis.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  globalThis.window = {
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.document = {
    documentElement: { dataset: {} },
  };

  t.after(() => {
    if (prevLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLocalStorage;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  });

  const html = renderToString(createElement(Admin));
  assert.match(html, /name="password"/);
  assert.match(html, /type="password"/);
  assert.doesNotMatch(html, /name="email"/);
  assert.doesNotMatch(html, /type="email"/);
});

test('main entry renders admin panel directly without customer routes', () => {
  const mainSource = fs.readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(mainSource, /Customer/);
  assert.doesNotMatch(mainSource, /parseCustomerRoute/);
});
