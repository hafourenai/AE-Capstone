import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOrderNotes, ORDER_NOTES_LIMIT } from '../src/utils/customerOrderNotes.js';

test('delivery address, location and notes for selected menu items reach the existing notes field', () => {
  const notes = buildOrderNotes({
    address: ' Jl. Merdeka 10, Bandung ',
    locationUrl: 'https://www.google.com/maps?q=-6.900000,107.600000',
    menus: [{ id: 'ayam', name: 'Ayam bakar' }, { id: 'teh', name: 'Es teh' }],
    quantities: { ayam: 2, teh: 0 },
    itemNotes: { ayam: ' Sambal dipisah ', teh: 'Tanpa es' },
    orderNote: 'Hubungi saat tiba',
  });
  assert.match(notes, /Alamat: Jl. Merdeka 10, Bandung/);
  assert.match(notes, /Lokasi: https:\/\/www.google.com\/maps\?q=-6.900000,107.600000/);
  assert.match(notes, /Ayam bakar ×2: Sambal dipisah/);
  assert.match(notes, /Catatan: Hubungi saat tiba/);
  assert.doesNotMatch(notes, /Tanpa es|Es teh/);
});

test('menu notes are optional and address can be replaced by a current location', () => {
  const notes = buildOrderNotes({ locationUrl: 'https://www.google.com/maps?q=1,2' });
  assert.equal(notes, 'Lokasi: https://www.google.com/maps?q=1,2');
});

test('combined details are not silently truncated beyond the existing API limit', () => {
  assert.equal(ORDER_NOTES_LIMIT, 500);
  assert.throws(() => buildOrderNotes({ address: 'a'.repeat(ORDER_NOTES_LIMIT) }), /500 karakter/);
});

test('delivery details must contain an address or location', () => {
  assert.throws(() => buildOrderNotes({ address: '   ' }), /alamat lengkap atau gunakan lokasi/);
});
