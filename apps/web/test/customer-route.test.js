import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCustomerRoute } from '../src/utils/customerRoute.js';

test('tracking route parses encoded reference and token on canonical path', () => {
  globalThis.window = { location: { pathname: '/lacak/ord-abc%201', search: '?t=secure-token' } };
  try { assert.deepEqual(parseCustomerRoute(), { mode: 'track', reference: 'ORD-ABC 1', token: 'secure-token' }); }
  finally { delete globalThis.window; }
});

test('legacy tracking route remains an alias', () => {
  globalThis.window = { location: { pathname: '/track/ORD-123', search: '?t=token' } };
  try { assert.deepEqual(parseCustomerRoute(), { mode: 'track', reference: 'ORD-123', token: 'token' }); }
  finally { delete globalThis.window; }
});
