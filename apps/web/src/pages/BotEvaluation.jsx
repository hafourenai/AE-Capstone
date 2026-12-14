import { useCallback, useEffect, useState } from 'react';
import { Archive, BrainCircuit, Trash2 } from 'lucide-react';
import { request } from '../api/client.js';
import { formatDateTime } from '../utils/format.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';

export default function BotEvaluation({ token, onError }) {
  const [failed, setFailed] = useState([]);
  const [learned, setLearned] = useState([]);
  const [menus, setMenus] = useState([]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ intent: 'pesan', menuId: '', qty: 1 });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmation, setConfirmation] = useState(null);

  const load = useCallback(async () => {
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [failedList, learnedList, menuList] = await Promise.all([
        request('/admin/failed-messages', { headers }),
        request('/admin/learned-examples', { headers }),
        request('/admin/menus', { headers }),
      ]);
      setFailed(failedList);
      setLearned(learnedList);
      setMenus(menuList.filter(menu => menu.active));
    } catch (error) { onError(error.message); }
  }, [token, onError]);

  useEffect(() => { load(); }, [load]);
  const flash = message => { setNotice(message); window.setTimeout(() => setNotice(''), 3000); };
  const headers = { Authorization: `Bearer ${token}` };

  const teach = async event => {
    event.preventDefault();
    if (!editing) return;
    try {
      setSaving(true);
      const items = form.intent === 'pesan' ? [{ menuId: form.menuId, qty: Number(form.qty) }] : [];
      await request(`/admin/failed-messages/${editing.id}/learn`, {
        method: 'POST', headers, body: JSON.stringify({ intent: form.intent, items }),
      });
      setEditing(null);
      flash('Pelajaran disimpan dan langsung aktif.');
      await load();
    } catch (error) { onError(error.message); } finally { setSaving(false); }
  };

  const archive = async item => {
    try {
      setSaving(true);
      await request(`/admin/failed-messages/${item.id}/resolve`, { method: 'PATCH', headers });
      flash('Pesan diarsipkan tanpa mengajari bot.');
      await load();
    } catch (error) { onError(error.message); } finally { setSaving(false); }
  };

  const remove = item => setConfirmation({tone:'danger',title:'Hapus pesan ini?',message:`Pesan “${item.raw}” akan dihapus permanen.`,note:'Pesan ini tidak akan digunakan untuk pembelajaran bot.',actionLabel:'Hapus pesan',onConfirm:async()=>{try{setSaving(true);await request(`/admin/failed-messages/${item.id}`,{method:'DELETE',headers});if(editing?.id===item.id)setEditing(null);flash('Pesan dihapus permanen.');setConfirmation(null);await load();}catch(error){onError(error.message);}finally{setSaving(false);}}});

  return (
    <div className="evaluation-stack">
      {notice && <p className="settings-notice">{notice}</p>}
      <section className="evaluation-guide">
        <BrainCircuit />
        <div><p className="eyebrow">AUTO-LEARNING TERKENDALI</p><h2>Ajarkan sekali, langsung aktif.</h2><p>Bot hanya belajar setelah persetujuan admin. <b>Ajarkan</b> menyimpan contoh ke database, <b>Arsipkan</b> menyimpannya sebagai riwayat, dan <b>Hapus</b> membuangnya permanen.</p></div>
      </section>

      <section className="data-panel settings-panel evaluation-panel">
        <div className="panel-heading"><div><p className="eyebrow">PERLU DITINJAU</p><h2>Pesan gagal dipahami</h2></div><span>{failed.length} pesan</span></div>
        <div className="evaluation-list">
          {failed.map(item => (
            <article className="evaluation-item" key={item.id}>
              <div className="evaluation-copy"><blockquote>“{item.raw}”</blockquote><small><time className="data-value">{formatDateTime(item.created_at)}</time> · {item.reason || 'tidak dipahami'}</small></div>
              <div className="evaluation-actions">
                <button className="teach" onClick={() => { setEditing(item); setForm({ intent: 'pesan', menuId: menus[0]?.id || '', qty: 1 }); }} disabled={saving}><BrainCircuit /> Ajarkan</button>
                <button onClick={() => archive(item)} disabled={saving}><Archive /> Arsipkan</button>
                <button className="danger" onClick={() => remove(item)} disabled={saving}><Trash2 /> Hapus</button>
              </div>
              {editing?.id === item.id && (
                <form className="learning-form" onSubmit={teach}>
                  <label>Maksud pelanggan<select value={form.intent} onChange={event => setForm({ ...form, intent: event.target.value })}>
                    <option value="pesan">Memesan makanan</option><option value="keluhan">Keluhan</option><option value="tanya_menu">Tanya menu</option><option value="tanya_jam">Tanya jam buka</option><option value="tanya_lokasi">Tanya lokasi</option><option value="cek_status">Cek status pesanan / keluhan</option><option value="bicara_admin">Minta admin</option><option value="batal">Membatalkan</option><option value="lainnya">Lainnya</option>
                  </select></label>
                  {form.intent === 'pesan' && <><label>Menu<select required value={form.menuId} onChange={event => setForm({ ...form, menuId: event.target.value })}><option value="">Pilih menu</option>{menus.map(menu => <option key={menu.id} value={menu.id}>{menu.name}</option>)}</select></label><label>Jumlah<input type="number" min="1" max="99" value={form.qty} onChange={event => setForm({ ...form, qty: event.target.value })} /></label></>}
                  <div><button disabled={saving}>Simpan &amp; aktifkan</button><button type="button" className="ghost" onClick={() => setEditing(null)}>Batal</button></div>
                </form>
              )}
            </article>
          ))}
          {!failed.length && <div className="empty-state"><b>Semua sudah ditinjau</b><span>Tidak ada pesan gagal yang menunggu keputusan.</span></div>}
        </div>
      </section>

      <ConfirmDialog confirm={confirmation} onClose={()=>setConfirmation(null)} busy={saving} />
      <section className="data-panel settings-panel learned-panel">
        <div className="panel-heading"><div><p className="eyebrow">MEMORI BOT</p><h2>Pelajaran aktif</h2></div><span>{learned.length} contoh</span></div>
        <div className="settings-rows">{learned.slice(0, 20).map(item => <div className="settings-row" key={item.id}><div className="settings-row-head"><b>“{item.phrase_raw}”</b><small>{item.intent}</small></div>{item.items.length > 0 && <p className="field-help">{item.items.map(entry => `${entry.qty}× ${entry.menu}`).join(', ')}</p>}</div>)}{!learned.length && <p className="field-help settings-row">Belum ada pelajaran aktif.</p>}</div>
      </section>
    </div>
  );
}
