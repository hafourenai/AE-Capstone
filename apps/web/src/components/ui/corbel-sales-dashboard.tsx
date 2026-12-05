import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { CSSProperties } from 'react';
import { ArrowRight, Download, FileSpreadsheet } from 'lucide-react';
import JSZip from 'jszip';
import { XMLBuilder, XMLParser } from 'fast-xml-parser';
import './dashboard.css';

type Summary = {
  month: string; source: string; generatedAt: string;
  stats: { orders: number; activeValue: number; revenue: number; completed: number; cancelled: number; units: number; complaints: number };
  monthly: { month: string; orders: number; revenue: number }[];
  heat: { day: number; slot: number; count: number }[];
  channels: { source: string; count: number }[];
  forecast: { available: boolean; reason?: string; observedDays: number; method: string; backtest?: { mae: number; baselineMae: number }; predictions?: { day: string; orders: number; low: number; high: number }[]; notice?: string };
};
type Props = { token: string; revision: number; request: (path: string, options: object) => Promise<Summary>; onGo: (kind: string) => void; onLogout: () => void; theme: 'light'|'dark' };
const money = (n: number) => `Rp ${n.toLocaleString('id-ID')}`;
const months = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
const days = ['Sen','Sel','Rab','Kam','Jum','Sab','Min'];
const slots = ['00–06','06–12','12–18','18–24'];
const channels = [['ALL','Semua'],['WEB','Website'],['WHATSAPP','WhatsApp']];
const templateUrl = '/Template_Cantik_Dashboard_Sambal_Joelid.xlsx';

export default function CorbelDashboard({ token, revision, request, onGo, onLogout, theme }: Props) {
  const [month, setMonth] = useState(() => new Date(Date.now()+7*3600000).toISOString().slice(0,7));
  const [source, setSource] = useState('ALL');
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState(Number(month.slice(5))-1);
  const [preview, setPreview] = useState<number | null>(null);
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
  const counts = months.map((_,i)=>view?.monthly.find(row=>Number(row.month)===i+1)?.orders || 0);
  const nowWib = new Date(Date.now()+7*3600000);
  const currentYear = nowWib.getUTCFullYear();
  const currentMonth = nowWib.getUTCMonth();
  const max = Math.max(1, ...revenue);
  const heatMax = Math.max(1, ...(view?.heat.map(h => h.count) || []));
  const share = s?.orders ? s.completed / s.orders : 0;
  const web = view?.channels.find(c => c.source === 'WEB')?.count || 0;
  const wa = view?.channels.find(c => c.source === 'WHATSAPP')?.count || 0;
  const activeMonth = preview ?? selected;
  const exportExcel = async () => {
    if (!view) return;
    setExporting(true);
    try {
      const response=await fetch(templateUrl);
      if(!response.ok) throw new Error('Template ekspor tidak dapat dimuat.');
      const zip=await JSZip.loadAsync(await response.arrayBuffer());
      const mainPath='xl/worksheets/sheet1.xml', dataPath='xl/worksheets/sheet2.xml';
      const parser=new XMLParser({ignoreAttributes:false,attributeNamePrefix:'@_',parseTagValue:false});
      const builder=new XMLBuilder({ignoreAttributes:false,attributeNamePrefix:'@_',format:false,suppressEmptyNode:false});
      const mainXml=await zip.file(mainPath)?.async('string'), dataXml=await zip.file(dataPath)?.async('string');
      if(!mainXml||!dataXml) throw new Error('Struktur template ekspor tidak sesuai.');
      const main=parser.parse(mainXml), sourceSheet=parser.parse(dataXml);
      const setCell=(sheet: any,ref: string,value: string|number)=>{
        const rows: any[]=Array.isArray(sheet.worksheet.sheetData.row) ? sheet.worksheet.sheetData.row : [sheet.worksheet.sheetData.row]; const rowNum=Number(ref.match(/\d+$/)![0]);
        let row=rows.find(item=>Number(item['@_r'])===rowNum);
        if(!row){row={'@_r':String(rowNum),c:[]};rows.push(row);rows.sort((a,b)=>Number(a['@_r'])-Number(b['@_r']));}
        if(!Array.isArray(row.c)) row.c=[row.c];
        let cell=row.c.find((item: any)=>item['@_r']===ref);
        if(!cell){cell={'@_r':ref,'@_s':'24'};row.c.push(cell);}
        delete cell.is; delete cell.f; delete cell.v;
        if(typeof value==='number'){cell['@_t']='n';cell.v=String(value);} else {cell['@_t']='inlineStr';cell.is={t:String(value)};}
      };
      const date=new Date(view.generatedAt).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'long',timeStyle:'short'});
      setCell(main,'B2',' DASHBOARD PERFORMA - SAMBAL JOELID');
      setCell(main,'B3',`  Pembaruan ${date} WIB · ${view.month} · ${source==='ALL'?'Semua kanal':source==='WEB'?'Website':'WhatsApp'}`);
      setCell(main,'B6','TOTAL SELESAI (TAHUN)'); setCell(main,'B7',revenue.reduce((a,b)=>a+b,0));
      setCell(main,'G6',`PESANAN (${months[Number(month.slice(5))-1].toUpperCase()})`); setCell(main,'G7',s!.orders);
      setCell(main,'L6',`ITEM TERJUAL (${months[Number(month.slice(5))-1].toUpperCase()})`); setCell(main,'L7',s!.units);
      setCell(main,'Q6',`KELUHAN (${months[Number(month.slice(5))-1].toUpperCase()})`); setCell(main,'Q7',s!.complaints);
      setCell(sourceSheet,'A1','Metrik'); setCell(sourceSheet,'B1',`Nilai (${view.month})`);
      setCell(sourceSheet,'A2','Nilai pesanan aktif'); setCell(sourceSheet,'B2',s!.activeValue);
      setCell(sourceSheet,'A3','Nilai pesanan selesai'); setCell(sourceSheet,'B3',s!.revenue);
      setCell(sourceSheet,'A4','Item terjual'); setCell(sourceSheet,'B4',s!.units);
      setCell(sourceSheet,'A5','Pesanan'); setCell(sourceSheet,'B5',s!.orders);
      setCell(sourceSheet,'A6','Keluhan'); setCell(sourceSheet,'B6',s!.complaints);
      setCell(sourceSheet,'A7','Total pesanan selesai tahun terpilih'); setCell(sourceSheet,'B7',revenue.reduce((a,b)=>a+b,0));
      setCell(sourceSheet,'A8','Bulan'); setCell(sourceSheet,'B8','Nilai pesanan selesai (IDR)');
      months.forEach((name,i)=>{setCell(sourceSheet,`A${9+i}`,`${name} ${month.slice(0,4)}`);setCell(sourceSheet,`B${9+i}`,revenue[i]);});
      setCell(sourceSheet,'A22','Sumber'); setCell(sourceSheet,'B22',source==='ALL'?'Semua':source==='WEB'?'Website':'WhatsApp');
      setCell(sourceSheet,'A23','Tanggal ekspor'); setCell(sourceSheet,'B23',`${date} WIB`);
      zip.file(mainPath,builder.build(main)); zip.file(dataPath,builder.build(sourceSheet));
      const blob=await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
      const url=URL.createObjectURL(blob); const link=document.createElement('a');
      link.href=url; link.download=`sambal-joelid-dashboard-${month}-${source.toLowerCase()}.xlsx`;
      document.body.appendChild(link); link.click(); link.remove(); window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch(e) { setError(e instanceof Error ? e.message : 'Ekspor Excel gagal.'); }
    finally { setExporting(false); }
  };
  const tiles = [
    { label:'Nilai pesanan aktif', value:s ? money(s.activeValue) : '—', note:'Baru, dikonfirmasi & diproses', go:'orders', tone:'tomato' },
    { label:'Nilai pesanan selesai', value:s ? money(s.revenue) : '—', note:'Pesanan selesai · bulan terpilih', go:'orders', tone:'sun' },
    { label:'Item terjual', value:s ? s.units.toLocaleString('id-ID') : '—', note:'Dari pesanan yang selesai', go:'orders', tone:'leaf' },
    { label:'Keluhan masuk', value:s ? s.complaints.toLocaleString('id-ID') : '—', note:'Pada periode terpilih', go:'complaints', tone:'cream' },
  ];
  return <section className="cb-dashboard" data-theme={theme} aria-label="Dashboard Sambal Joelid" aria-busy={loading}>
    <div className="cb-toolbar">
      <div className="cb-segments" role="group" aria-label="Sumber pesanan">{channels.map(([id,label])=><button key={id} aria-pressed={source===id} onClick={()=>setSource(id)}>{label}</button>)}</div>
      <label className="cb-period">Periode <input aria-label="Periode dashboard" type="month" min="2000-01" max="9998-12" value={month} onChange={e=>{if(e.target.value) { setMonth(e.target.value); setSelected(Number(e.target.value.slice(5))-1); setPreview(null); }}} /></label>
      <button className="cb-export" disabled={!view || loading || exporting || !!error} onClick={exportExcel}><FileSpreadsheet size={16}/> {exporting?'Menyiapkan Excel…':'Ekspor Excel'}</button>
    </div>
    {error && <div role="alert" className="cb-notice">{error} <button onClick={()=>setRetry(n=>n+1)}>Coba lagi</button></div>}
    <div className="cb-kpis">{tiles.map((tile,i)=><motion.article key={tile.label} className={`cb-kpi cb-kpi-${tile.tone}`} initial={reduce ? false : {opacity:0,y:12}} animate={{opacity:1,y:0}} transition={{duration:.38,delay:i*.055}}>
      <h2>{tile.label}</h2><strong>{tile.value}</strong><p>{tile.note}</p><button onClick={()=>onGo(tile.go)}>Lihat {tile.go==='orders' ? 'pesanan' : 'keluhan'} <ArrowRight size={14}/></button>
    </motion.article>)}</div>
    <div className="cb-charts">
      <article className="cb-performance"><div className="cb-card-kicker">STATUS OPERASIONAL</div><h2>Penyelesaian pesanan</h2><p>Gambaran perjalanan pesanan bulan ini.</p>
        <div className="cb-gauge"><svg viewBox="0 0 240 145" role="img" aria-label={`${Math.round(share*100)} persen pesanan selesai`}><path d="M30 125 A90 90 0 0 1 210 125" fill="none" stroke="currentColor" opacity=".16" strokeWidth="14" strokeLinecap="round"/><motion.path d="M30 125 A90 90 0 0 1 210 125" fill="none" stroke="currentColor" strokeWidth="14" strokeLinecap="round" initial={false} animate={{pathLength:share}} transition={{duration:reduce ? 0 : .75}}/></svg><strong>{s?.orders ? `${Math.round(share*100)}%` : '—'}</strong></div>
        <h3>{s ? `${s.completed} dari ${s.orders} pesanan selesai` : 'Memuat ringkasan…'}</h3><p>{s ? `${s.cancelled} dibatalkan · ${s.orders-s.completed-s.cancelled} masih berjalan` : 'Ringkasan data operasional'}</p>
        <button onClick={()=>onGo('orders')}>Buka daftar pesanan <ArrowRight size={15}/></button>
      </article>
      <article className="cb-card cb-revenue"><header><div><span className="cb-card-kicker">TREN TAHUNAN</span><h2>Nilai pesanan selesai</h2><p>Rekap bulanan · tanggal pesanan masuk</p></div><span className="cb-year">{month.slice(0,4)} <i>IDR</i></span></header>
        <div className="cb-chart-value" aria-live="polite"><strong>{view ? money(revenue[activeMonth]) : '—'}</strong><span>{months[activeMonth]} {month.slice(0,4)} <b>·</b> {counts[activeMonth]} pesanan</span></div>
        <div className="cb-bars" onMouseLeave={()=>setPreview(null)}>{months.map((m,i)=>{const future=Number(month.slice(0,4))>currentYear || (Number(month.slice(0,4))===currentYear && i>currentMonth);return <button key={m} type="button" className={`${i===selected?'selected':''} ${i===preview?'preview':''} ${future?'future':''}`} aria-pressed={i===selected} aria-label={`${m}: ${future?'belum berlangsung':money(revenue[i])}`} onMouseEnter={()=>setPreview(i)} onFocus={()=>setPreview(i)} onBlur={()=>setPreview(null)} onClick={()=>{setSelected(i);setPreview(null);}}><span className="cb-bar-track"><motion.i initial={false} animate={{height:`${future?0:Math.max(revenue[i] ? 2 : 0,revenue[i]/max*100)}%`}} transition={{duration:reduce ? 0 : .55}}/></span><small>{m}</small></button>;})}</div>
        <div className="cb-chart-foot"><span><i/> Selesai</span><span><i/> Bulan mendatang tidak ditampilkan sebagai nol</span></div>
      </article>
      <article className="cb-card cb-heat"><header><div><span className="cb-card-kicker">WAKTU PESANAN</span><h2>Kapan pesanan masuk?</h2><p>Hari dan rentang jam · WIB · {month}</p></div><span className="cb-heat-legend">SEPI <i/> RAMAI</span></header>
        <div className="cb-heat-grid"><span/>{days.map(d=><small key={d}>{d}</small>)}{slots.map((slot,r)=><div className="cb-heat-row" key={slot}><small>{slot}</small>{days.map((day,c)=>{const count=view?.heat.find(h=>h.day===c && h.slot===r)?.count || 0; return <button key={day} aria-label={`${day} ${slot} WIB: ${count} pesanan`} title={`${day} ${slot} WIB: ${count} pesanan`} style={{'--cb-heat':`${count?18+count/heatMax*82:4}%` } as CSSProperties}>{count || <span aria-hidden="true">·</span>}</button>;})}</div>)}</div>
      </article>
      <article className="cb-card cb-forecast"><header><div><span className="cb-card-kicker">PERKIRAAN 7 HARI</span><h2>Perkiraan jumlah pesanan</h2><p>Berdasarkan hari yang sama minggu lalu · bukan target penjualan</p></div><span className="cb-forecast-tag">UJI HISTORIS</span></header>
        {view?.forecast.available ? <><div className="cb-forecast-list">{view.forecast.predictions?.map(day=><div key={day.day}><time>{new Date(`${day.day}T12:00:00`).toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short'})}</time><strong>{day.orders} pesanan</strong><span>rentang {day.low}–{day.high}</span></div>)}</div><p className="cb-forecast-note">{view.forecast.notice} Galat historis mingguan: {view.forecast.backtest?.mae.toFixed(1)} pesanan/hari.</p></> : <div className="cb-forecast-empty"><strong>Belum layak ditampilkan</strong><p>{view?.forecast.reason || 'Memuat pemeriksaan riwayat.'} Data tercatat: {view?.forecast.observedDays ?? 0} hari kalender.</p></div>}
      </article>
      <article className="cb-card cb-sources"><header><div><span className="cb-card-kicker">ASAL PESANAN</span><h2>Kanal pemesanan</h2><p>Komposisi bulan terpilih</p></div></header><div className="cb-donut-layout"><div><strong className="cb-total">{s?.orders ?? '—'}</strong><p>Total pesanan</p><ul><li><i/>Website <b>{web}</b></li><li><i/>WhatsApp <b>{wa}</b></li></ul></div><div className="cb-donut" role="img" aria-label={`Website ${web}, WhatsApp ${wa}`} style={{background:s?.orders ? `conic-gradient(var(--cb-red) ${web/s.orders*100}%, var(--cb-green) 0)` : 'var(--cb-line)'}}><span><b>{s?.orders ? `${Math.round(wa/s.orders*100)}%` : '—'}</b><small>WhatsApp</small></span></div></div></article>
    </div>
    <footer className="cb-footer"><span role="status">{loading ? 'Memperbarui data…' : !s?.orders && !error ? 'Belum ada pesanan pada periode ini.' : 'Angka dirangkum dari pesanan dan keluhan tercatat.'}</span><span>{view && `Diperbarui ${new Date(view.generatedAt).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta'})} WIB`}</span></footer>
  </section>;
}
