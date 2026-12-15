// Keep the existing order payload and API's 500-character notes limit intact.
export const ORDER_NOTES_LIMIT = 500;

export function buildOrderNotes({ address = '', locationUrl = '', menus = [], quantities = {}, itemNotes = {}, orderNote = '' } = {}) {
  if (!address.trim() && !locationUrl) {
    throw new Error('Isi alamat lengkap atau gunakan lokasi terkini sebelum mengirim pesanan.');
  }
  const lines = [];
  if (address.trim()) lines.push(`Alamat: ${address.trim()}`);
  if (locationUrl) lines.push(`Lokasi: ${locationUrl}`);
  for (const menu of menus) {
    const note = (itemNotes[menu.id] || '').trim();
    if (quantities[menu.id] > 0 && note) lines.push(`${menu.name} ×${quantities[menu.id]}: ${note}`);
  }
  if (orderNote.trim()) lines.push(`Catatan: ${orderNote.trim()}`);
  const notes = lines.join('\n');
  if (notes.length > ORDER_NOTES_LIMIT) {
    throw new Error(`Alamat, lokasi, dan seluruh catatan maksimal ${ORDER_NOTES_LIMIT} karakter (saat ini ${notes.length}). Ringkas isian Anda; data tidak akan dipotong otomatis.`);
  }
  return notes;
}
