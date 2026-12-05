// Adapted from the Corbel dashboard reference by Code and Chill (dashboard.md).
import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Download, Moon, Sun } from 'lucide-react';
import './dashboard.css';

type Summary = {
  month: string; source: string; generatedAt: string;
  stats: { orders: number; activeValue: number; revenue: number; completed: number; cancelled: number; units: number; complaints: number };
  monthly: { month: string; orders: number; revenue: number }[];
  heat: { day: number; slot: number; count: number }[];
  channels: { source: string; count: number }[];
};
type Props = { token: string; revision: number; request: (path: string, options: object) => Promise<Summary>; onGo: (kind: string) => void; onLogout: () => void };
const money = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;
const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
const days = ['Sen','Sel','Rab','Kam','Jum','Sab','Min'];
const slots = ['00–06','06–12','12–18','18–24'];
const channels = [['ALL','Semua'],['WEB','Website'],['WHATSAPP','WhatsApp']];

export default function CorbelDashboard({ token, revision, request, onGo, onLogout }: Props) {
  const [month, setMonth] = useState(() => new Date(Date.now()+7*3600000).toISOString().slice(0,7));
  const [source, setSource] = useState('ALL');
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [dark, setDark] = useState(false);
  const [selected, setSelected] = useState(Number(month.slice(5))-1);
  const reduce = useReducedMotion();
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    request(`/admin/dashboard?month=${month}&source=${source}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(value => { if (active) setData(value); })
      .catch(e => { if (active) { setError(e.message); if (e.status === 401) onLogout(); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, revision, month, source, request, retry, onLogout]);
  const fresh = data?.month === month && data?.source === source;
  const view = fresh ? data : null;
  const s = view?.stats;
  const revenue = months.map((_, i) => view?.monthly.find(row => Number(row.month) === i+1)?.revenue || 0);
  const max = Math.max(1, ...revenue);
  const heatMax = Math.max(1, ...(view?.heat.map(h => h.count) || []));
  const share = s?.orders ? s.completed / s.orders : 0;
  const web = view?.channels.find(c => c.source === 'WEB')?.count || 0;
  const wa = view?.channels.find(c => c.source === 'WHATSAPP')?.count || 0;
  const exportCsv = () => {
    if (!view) return;
    const rows = [['Sambal Joelid',view.month,view.source],['Metrik','Nilai'],['Nilai pesanan aktif',s!.activeValue],['Nilai pesanan selesai',s!.revenue],['Item terjual',s!.units],['Keluhan',s!.complaints],['Pesanan',s!.orders],[],['Bulan','Nilai pesanan selesai (IDR)'],...months.map((m,i)=>[`${m} ${month.slice(0,4)}`,revenue[i]])];
    const csv = '\uFEFF' + rows.map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type:'text/csv;charset=utf-8' }));
    const link = document.createElement('a'); link.href=url; link.download=`sambal-joelid-${month}-${source}.csv`; link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  const tiles = [
    { label:'Nilai pesanan aktif', value:s ? money(s.activeValue) : '—', note:'Baru, dikonfirmasi & diproses', go:'orders' },
    { label:'Nilai pesanan selesai', value:s ? money(s.revenue) : '—', note:'Berdasarkan tanggal pesanan masuk', go:'orders' },
    { label:'Item terjual', value:s ? s.units.toLocaleString('id-ID') : '—', note:'Item dari pesanan selesai', go:'orders' },
    { label:'Keluhan masuk', value:s ? s.complaints.toLocaleString('id-ID') : '—', note:'Laporan pada periode terpilih', go:'complaints' },
  ];
  return <section className="cb-dashboard" data-theme={dark ? 'dark' : 'light'} aria-label="Dashboard Sambal Joelid" aria-busy={loading}>
    <div className="cb-toolbar">
      <div className="cb-segments" role="group" aria-label="Sumber pesanan">{channels.map(([id,label])=><button key={id} aria-pressed={source===id} onClick={()=>setSource(id)}>{label}</button>)}</div>
      <label className="cb-period">Periode <input aria-label="Periode dashboard" type="month" min="2000-01" max="9998-12" value={month} onChange={e=>{if(e.target.value) { setMonth(e.target.value); setSelected(Number(e.target.value.slice(5))-1); }}} /></label>
      <button className="cb-icon" aria-label={dark ? 'Tema terang' : 'Tema gelap'} onClick={()=>setDark(!dark)}>{dark ? <Sun size={17}/> : <Moon size={17}/>}</button>
      <button className="cb-export" disabled={!view || loading || !!error} onClick={exportCsv}><Download size={15}/> Ekspor CSV</button>
    </div>
    {error && <div role="alert" className="cb-notice">{error} <button onClick={()=>setRetry(n=>n+1)}>Coba lagi</button></div>}
    <div className="cb-kpis">{tiles.map((tile,i)=><motion.article key={tile.label} className={`cb-kpi cb-tone-${i}`} initial={reduce ? false : {opacity:0,y:14}} animate={{opacity:1,y:0}} transition={{duration:.5,delay:i*.07}}>
      <h2>{tile.label}</h2><strong>{tile.value}</strong><p>{tile.note}</p><button onClick={()=>onGo(tile.go)}>Lihat {tile.go==='orders' ? 'pesanan' : 'keluhan'} <ArrowRight size={14}/></button>
    </motion.article>)}</div>
    <div className="cb-charts">
      <article className="cb-performance"><h2>Penyelesaian pesanan</h2><p>Setiap pesanan, sampai tuntas.</p>
        <div className="cb-gauge"><svg viewBox="0 0 240 145" role="img" aria-label={`${Math.round(share*100)} persen pesanan selesai`}><path d="M30 125 A90 90 0 0 1 210 125" fill="none" stroke="currentColor" opacity=".15" strokeWidth="16" strokeLinecap="round"/><motion.path d="M30 125 A90 90 0 0 1 210 125" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" initial={false} animate={{pathLength:share}} transition={{duration:reduce ? 0 : .9}}/></svg><strong>{s?.orders ? `${Math.round(share*100)}%` : '—'}</strong></div>
        <h3>{s ? `${s.completed} dari ${s.orders} pesanan selesai` : 'Memuat ringkasan…'}</h3><p>{s ? `${s.cancelled} dibatalkan · ${s.orders-s.completed-s.cancelled} masih aktif` : 'Data operasional Sambal Joelid'}</p>
        <button onClick={()=>onGo('orders')}>Buka pesanan <ArrowRight size={15}/></button>
      </article>
      <article className="cb-card cb-revenue"><header><div><h2>Nilai pesanan selesai</h2><p>Januari–Desember {month.slice(0,4)} · berdasarkan tanggal masuk</p></div><span>IDR</span></header>
        <div className="cb-chart-value" aria-live="polite"><strong>{view ? money(revenue[selected]) : '—'}</strong><span>{months[selected]} {month.slice(0,4)}</span></div>
        <div className="cb-bars">{months.map((m,i)=><button key={m} className={i===selected ? 'selected' : ''} aria-pressed={i===selected} aria-label={`${m}: ${money(revenue[i])}`} onClick={()=>setSelected(i)}><span className="cb-bar-track"><motion.i initial={false} animate={{height:`${Math.max(revenue[i] ? 2 : 0,revenue[i]/max*100)}%`}} transition={{duration:reduce ? 0 : .7}}/></span><small>{m}</small></button>)}</div>
      </article>
      <article className="cb-card cb-heat"><header><div><h2>Kapan pesanan masuk?</h2><p>Pola hari dan jam · WIB · {month}</p></div><span>Sepi → Ramai</span></header>
        <div className="cb-heat-grid"><span/>{days.map(d=><small key={d}>{d}</small>)}{slots.map((slot,r)=><div className="cb-heat-row" key={slot}><small>{slot}</small>{days.map((day,c)=>{const count=view?.heat.find(h=>h.day===c && h.slot===r)?.count || 0; return <button key={day} aria-label={`${day} ${slot} WIB: ${count} pesanan`} title={`${day} ${slot} WIB: ${count} pesanan`} style={{color: count/heatMax > .5 ? 'var(--cb-bg)' : 'var(--cb-text)', background:`color-mix(in srgb, var(--cb-accent) ${count ? 18+count/heatMax*82 : 5}%, var(--cb-surface))`}}>{count || <span aria-hidden="true">·</span>}</button>;})}</div>)}</div>
      </article>
      <article className="cb-card cb-sources"><header><div><h2>Sumber pesanan</h2><p>Pesanan pada periode terpilih</p></div></header><div className="cb-donut-layout"><div><strong className="cb-total">{s?.orders ?? '—'}</strong><p>Total pesanan</p><ul><li><i/>Website <b>{web}</b></li><li><i/>WhatsApp <b>{wa}</b></li></ul></div><div className="cb-donut" role="img" aria-label={`Website ${web}, WhatsApp ${wa}`} style={{background:s?.orders ? `conic-gradient(var(--cb-accent) ${web/s.orders*100}%, var(--cb-secondary) 0)` : 'var(--cb-line)'}}><span><b>{s?.orders ? `${Math.round(wa/s.orders*100)}%` : '—'}</b><small>WhatsApp</small></span></div></div></article>
    </div>
    <footer className="cb-footer"><span role="status">{loading ? 'Memperbarui data…' : !s?.orders && !error ? 'Belum ada pesanan pada periode ini.' : 'Ringkasan dari seluruh data pada sumber terpilih.'}</span><span>{view && `Diperbarui ${new Date(view.generatedAt).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta'})} WIB`}</span></footer>
  </section>;
}
