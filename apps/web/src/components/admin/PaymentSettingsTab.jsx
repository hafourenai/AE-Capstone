import { useEffect, useState } from 'react';
import { Plus, Trash2, Pencil, CreditCard } from 'lucide-react';
import { request } from '../../api/client.js';

const emptyAccount = { bankName: '', accountNumber: '', accountHolder: '' };
const banks = ['BCA', 'Mandiri', 'BRI', 'BNI', 'BSI', 'CIMB Niaga', 'Lainnya'];

export default function PaymentSettingsTab({ token, onNotice = () => {}, onError = () => {} }) {
  const [form, setForm] = useState({ qrisImage: '', qrisMerchant: '', adminWhatsapp: '', paymentInstructions: '', bankAccounts: [] });
  const [account, setAccount] = useState(emptyAccount);
  const [customBank, setCustomBank] = useState('');
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { request('/admin/settings/payment', { headers: { Authorization: `Bearer ${token}` } }).then(value => setForm(prev => ({ ...prev, ...value }))).catch(error => onError(error.message)); }, [token, onError]);

  const chooseImage = event => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 500 * 1024) { onError('Pilih gambar PNG/JPG/WebP maksimal 500 KB.'); event.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(1, 800 / image.width);
        const canvas = document.createElement('canvas'); canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        let data = canvas.toDataURL(file.type === 'image/webp' ? 'image/webp' : 'image/jpeg', .85);
        if (data.length > 1_000_000) { onError('Ukuran QRIS setelah kompresi harus di bawah 1 MB.'); return; }
        setForm(prev => ({ ...prev, qrisImage: data }));
      };
      image.onerror = () => onError('Gambar QRIS tidak dapat dibaca.'); image.src = reader.result;
    };
    reader.readAsDataURL(file);
  };
  const addAccount = () => {
    const bankName = account.bankName === 'Lainnya' ? customBank.trim() : account.bankName;
    if (!bankName || account.accountNumber.trim().length < 4 || account.accountHolder.trim().length < 2) return onError('Lengkapi data rekening bank.');
    setForm(prev => ({ ...prev, bankAccounts: [...prev.bankAccounts, { ...account, bankName }] })); setAccount(emptyAccount); setCustomBank('');
  };
  const save = async () => {
    if (form.adminWhatsapp && !/^62\d{8,15}$/.test(form.adminWhatsapp)) return onError('Nomor WhatsApp harus format 628xxx tanpa + atau spasi.');
    try { setSaving(true); await request('/admin/settings/payment', { method: 'PUT', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(form) }); setStatus('Tersinkron ke Web Pelanggan'); onNotice('Tersinkron ke Web Pelanggan'); }
    catch (error) { onError(error.message); } finally { setSaving(false); }
  };

  return <section className="data-panel settings-panel payment-settings">
    <header className="panel-heading settings-heading"><div><p className="eyebrow">PEMBAYARAN &amp; HANDOVER</p><h2>Pengaturan Pembayaran &amp; Handover Klien</h2><p>Atur QRIS, rekening transfer bank, dan WhatsApp konfirmasi. Perubahan otomatis tampil di checkout dan invoice pelanggan.</p></div></header>
    <div className="payment-settings-grid">
      <section className="payment-settings-card"><h3>1. QRIS Statis &amp; WhatsApp Admin</h3>
        <label className="qris-upload">{form.qrisImage ? <img src={form.qrisImage} alt="Preview QRIS" /> : <CreditCard size={28} />}<span>{form.qrisImage ? 'QRIS terpasang' : 'Unggah QRIS Toko'}<small>PNG, JPG, WebP · maksimal 500 KB</small></span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseImage} /></label>
        {form.qrisImage && <div className="qris-actions"><label className="action-btn-secondary">Ganti QRIS<input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseImage} /></label><button type="button" className="action-btn-danger" onClick={() => setForm(prev => ({ ...prev, qrisImage: '' }))}>Hapus QRIS</button></div>}
        <label>Nama Merchant QRIS<input maxLength="120" value={form.qrisMerchant} onChange={e => setForm({ ...form, qrisMerchant: e.target.value })} placeholder="Sambal Joelid" /></label>
        <label>Nomor WhatsApp Admin (Bukti Transfer)<input inputMode="numeric" value={form.adminWhatsapp} onChange={e => setForm({ ...form, adminWhatsapp: e.target.value.replace(/\D/g, '') })} placeholder="628xxxxxxxxxx" /><small>Format 628xxx tanpa + atau spasi</small></label>
        <label>Catatan Instruksi Pembayaran<textarea maxLength="500" rows="4" value={form.paymentInstructions} onChange={e => setForm({ ...form, paymentInstructions: e.target.value })} /></label>
      </section>
      <section className="payment-settings-card"><h3>2. Daftar Rekening Transfer Bank</h3>
        <div className="payment-account-list">{form.bankAccounts.map((bank, index) => <article key={`${bank.accountNumber}-${index}`}><div><b>{bank.bankName} — {bank.accountNumber}</b><small>Atas Nama: {bank.accountHolder}</small></div><button type="button" aria-label={`Edit ${bank.bankName}`} onClick={() => { setAccount(bank); setForm(prev => ({ ...prev, bankAccounts: prev.bankAccounts.filter((_, i) => i !== index) })); }}><Pencil size={15}/></button><button type="button" aria-label={`Hapus ${bank.bankName}`} onClick={() => setForm(prev => ({ ...prev, bankAccounts: prev.bankAccounts.filter((_, i) => i !== index) }))}><Trash2 size={16}/></button></article>)}{!form.bankAccounts.length && <p>Belum ada rekening ditambahkan.</p>}</div>
        <h4><Plus size={17}/> Tambah Rekening Baru</h4>
        <label>Nama Bank<select value={account.bankName} onChange={e => setAccount({ ...account, bankName: e.target.value })}><option value="">Pilih Bank</option>{banks.map(bank => <option key={bank}>{bank}</option>)}</select></label>
        {account.bankName === 'Lainnya' && <label>Nama bank lainnya<input value={customBank} onChange={e => setCustomBank(e.target.value)} /></label>}
        <label>Nomor Rekening<input value={account.accountNumber} onChange={e => setAccount({ ...account, accountNumber: e.target.value })} /></label>
        <label>Atas Nama Pemilik<input value={account.accountHolder} onChange={e => setAccount({ ...account, accountHolder: e.target.value })} /></label>
        <button type="button" className="action-btn-secondary" onClick={addAccount}><Plus size={15}/> Tambah ke Daftar</button>
      </section>
    </div>
    <footer className="payment-settings-footer"><button type="button" className="action-btn-primary" onClick={save} disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan Konfigurasi Pembayaran'}</button>{status && <span role="status">● {status}</span>}<small>Data digunakan pada checkout dan invoice pelanggan.</small></footer>
  </section>;
}
