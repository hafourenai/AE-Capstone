import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { CSSProperties, PointerEvent } from 'react';
import { ArrowRight, FileSpreadsheet } from 'lucide-react';
import JSZip from 'jszip';
import './dashboard.css';

type Summary = {
  month: string; source: string; branchId: string; generatedAt: string; branches?: { id: string; name: string; orders: number; revenue: number }[];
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

const xmlEscape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]!));
const statusLabel = (value: string) => ({NEW:'Diterima',CONFIRMED:'Dikonfirmasi',PROCESSING:'Diproses',COMPLETED:'Selesai',CANCELLED:'Dibatalkan',IN_REVIEW:'Ditinjau',IN_PROGRESS:'Ditangani',RESOLVED:'Terselesaikan',CLOSED:'Ditutup'}[value] || value);
const sourceLabel = (value: string) => value === 'WEB' ? 'Website' : value === 'WHATSAPP' ? 'WhatsApp' : 'Semua kanal';
const wibDate = (value: string) => {
  const normalized=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ','T')}Z` : value;
  return new Date(normalized).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).replace('.',':');
};
type ExcelCell = { value: string|number; style?: number; text?: boolean };
const excelCol = (index: number) => { let name=''; for(let n=index+1;n;n=Math.floor((n-1)/26)) name=String.fromCharCode(65+(n-1)%26)+name; return name; };
function worksheetXml(rows: ExcelCell[][], widths: number[], filterRow?: number, merges: string[] = []) {
  const rowXml=rows.map((row,rowIndex)=>`<row r="${rowIndex+1}">${row.map((cell,colIndex)=>{const ref=`${excelCol(colIndex)}${rowIndex+1}`,style=cell.style===undefined?'':` s="${cell.style}"`;return typeof cell.value==='number'&&!cell.text?`<c r="${ref}"${style}><v>${cell.value}</v></c>`:`<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${xmlEscape(cell.value)}</t></is></c>`;}).join('')}</row>`).join('');
  const lastCol=excelCol(Math.max(0,...rows.map(row=>row.length-1)));
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${filterRow||1}" topLeftCell="A${(filterRow||1)+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((width,i)=>`<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${rowXml}</sheetData>${filterRow?`<autoFilter ref="A${filterRow}:${lastCol}${Math.max(filterRow,rows.length)}"/>`:''}${merges.length?`<mergeCells count="${merges.length}">${merges.map(ref=>`<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`:''}</worksheet>`;
}
async function createReportWorkbook(report: any, generatedAt: string) {
  const zip=new JSZip();
  const sheetNames=['Ringkasan','Pesanan','Rincian Item','Keluhan'];
  const summary: ExcelCell[][]=[
    [{value:'LAPORAN OPERASIONAL SAMBAL JOELID',style:4}],
    [{value:'Informasi laporan',style:1},{value:'Nilai',style:1},{value:'Penjelasan',style:1}],
    [{value:'Periode'},{value:`${report.startDate} s.d. ${report.endDate}`},{value:'Tanggal pesanan/keluhan masuk berdasarkan WIB'}],
    [{value:'Kanal'},{value:sourceLabel(report.source)},{value:'Sumber data yang disertakan'}],
    [{value:'Waktu ekspor'},{value:`${wibDate(generatedAt)} WIB`},{value:'Status data mengikuti kondisi saat file diekspor'}],
    [{value:'Cabang'},{value:report.branchName||'Semua cabang'},{value:'Pesanan dan keluhan dibatasi sesuai cabang terpilih'}],
    [{value:''},{value:''},{value:''}],
    [{value:'Metrik',style:1},{value:'Nilai',style:1},{value:'Arti dan dasar perhitungan',style:1}],
    [{value:'Jumlah seluruh pesanan'},{value:report.stats.orders,style:3},{value:'Semua pesanan yang masuk pada periode, termasuk yang dibatalkan'}],
    [{value:'Pesanan selesai'},{value:report.stats.completed,style:3},{value:'Pesanan berstatus Selesai saat file diekspor'}],
    [{value:'Pesanan masih aktif'},{value:report.stats.orders-report.stats.completed-report.stats.cancelled,style:3},{value:'Status Diterima, Dikonfirmasi, atau Diproses'}],
    [{value:'Pesanan dibatalkan'},{value:report.stats.cancelled,style:3},{value:'Pesanan berstatus Dibatalkan'}],
    [{value:'Nilai pesanan aktif'},{value:report.stats.activeValue,style:2},{value:'Total rupiah pesanan Diterima, Dikonfirmasi, dan Diproses'}],
    [{value:'Nilai pesanan selesai'},{value:report.stats.revenue,style:2},{value:'Total rupiah pesanan Selesai; bukan bukti pembayaran diterima'}],
    [{value:'Item terjual'},{value:report.stats.units,style:3},{value:'Jumlah item hanya dari pesanan berstatus Selesai'}],
    [{value:'Keluhan masuk'},{value:report.stats.complaints,style:3},{value:'Semua keluhan yang masuk pada periode'}],
  ];
  const orderRows: ExcelCell[][]=[];
  for(const order of report.orders) orderRows.push([{value:order.branchName||'Tanpa cabang'},{value:order.reference},{value:wibDate(order.createdAt)},{value:order.customer},{value:order.phone,text:true},{value:sourceLabel(order.source)},{value:statusLabel(order.status)},{value:order.total,style:2},{value:order.items.length,style:3},{value:order.items.reduce((sum:number,item:any)=>sum+item.quantity,0),style:3}]);
  const orders: ExcelCell[][]=[[{value:'Cabang',style:1},{value:'Nomor Tiket',style:1},{value:'Tanggal (WIB)',style:1},{value:'Pelanggan',style:1},{value:'Telepon',style:1},{value:'Kanal',style:1},{value:'Status',style:1},{value:'Total Pesanan',style:1},{value:'Jenis Item',style:1},{value:'Jumlah Item',style:1}],...orderRows];
  const itemRows: ExcelCell[][]=[]; const merges:string[]=[];
  for(const order of report.orders){const first=itemRows.length+2;const lines=Math.max(1,order.items.length);for(let i=0;i<lines;i++){const item=order.items[i];itemRows.push(i===0?[{value:order.branchName||'Tanpa cabang'},{value:order.reference},{value:wibDate(order.createdAt)},{value:order.customer},{value:statusLabel(order.status)},{value:order.total,style:2},{value:item?.menu||'—'},{value:item?.quantity||0,style:3},{value:item?.unitPrice||0,style:2},{value:item?.subtotal||0,style:2}]:[{value:''},{value:''},{value:''},{value:''},{value:''},{value:''},{value:item.menu},{value:item.quantity,style:3},{value:item.unitPrice,style:2},{value:item.subtotal,style:2}]);}if(lines>1)for(const col of ['A','B','C','D','E','F'])merges.push(`${col}${first}:${col}${first+lines-1}`);}
  const items: ExcelCell[][]=[[{value:'Cabang',style:1},{value:'Nomor Tiket',style:1},{value:'Tanggal (WIB)',style:1},{value:'Pelanggan',style:1},{value:'Status',style:1},{value:'Total Pesanan',style:1},{value:'Menu',style:1},{value:'Jumlah',style:1},{value:'Harga Satuan',style:1},{value:'Subtotal',style:1}],...itemRows];
  const complaints: ExcelCell[][]=[[{value:'Nomor Laporan',style:1},{value:'Tanggal Masuk (WIB)',style:1},{value:'Pelanggan',style:1},{value:'Nomor Telepon',style:1},{value:'Kanal',style:1},{value:'Status Saat Ekspor',style:1},{value:'Isi Keluhan',style:1}],...report.complaints.map((item:any)=>[
    {value:item.reference},{value:wibDate(item.createdAt)},{value:item.customer},{value:item.phone,text:true},{value:sourceLabel(item.source)},{value:statusLabel(item.status)},{value:item.description}
  ])];
  const sheets=[worksheetXml(summary,[30,24,72],2,['A1:C1']),worksheetXml(orders,[24,20,23,24,20,14,20,18,18,15],1),worksheetXml(items,[24,20,23,24,20,18,38,12,18,18],1,merges),worksheetXml(complaints,[20,23,24,20,14,20,70],1)];
  zip.file('[Content_Types].xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetNames.map((name,i)=>`<sheet name="${name}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml',`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;Rp &quot;#,##0"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Arial"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Arial"/></font><font><b/><sz val="16"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF173D2B"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFD9D9D9"/></left><right style="thin"><color rgb="FFD9D9D9"/></right><top style="thin"><color rgb="FFD9D9D9"/></top><bottom style="thin"><color rgb="FFD9D9D9"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf></cellXfs></styleSheet>`);
  sheets.forEach((xml,i)=>zip.file(`xl/worksheets/sheet${i+1}.xml`,xml));
  return zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

export default function CorbelDashboard({ token, revision, request, onGo, onLogout, theme }: Props) {
  const [month, setMonth] = useState(() => new Date(Date.now()+7*3600000).toISOString().slice(0,7));
  const [calendarYear, setCalendarYear] = useState(Number(month.slice(0,4)));
  const today = new Date(Date.now()+7*3600000).toISOString().slice(0,10);
  const monthStart = `${month}-01`;
  const [exportOpen, setExportOpen] = useState(false);
  const [exportStart, setExportStart] = useState(monthStart);
  const [exportEnd, setExportEnd] = useState(today);
  const [source, setSource] = useState('ALL');
  const [branchId, setBranchId] = useState('ALL');
  const [branches, setBranches] = useState<{id:string;name:string}[]>([]);
  const [exportBranchId, setExportBranchId] = useState('ALL');
  useEffect(() => { request('/admin/branches', {headers:{Authorization:`Bearer ${token}`}}).then((value:any)=>setBranches(value)).catch(()=>setBranches([])); }, [request, token]);
  const [data, setData] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState(Number(month.slice(5))-1);
  const [preview, setPreview] = useState<number | null>(null);
  const [heatSelection, setHeatSelection] = useState<{day:number;slot:number;count:number}|null>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    request(`/admin/dashboard?month=${month}&source=${source}&branchId=${branchId}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(value => { if (active) setData(value); })
      .catch(e => { if (active) { setError(e.message); if (e.status === 401) onLogout(); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token, revision, month, source, branchId, request, retry, onLogout]);
  const fresh = data?.month === month && data?.source === source && data?.branchId === branchId;
  const view = fresh ? data : null;
  const s = view?.stats;
  const revenue = months.map((_, i) => view?.monthly.find(row => Number(row.month) === i+1)?.revenue || 0);
  const counts = months.map((_,i)=>view?.monthly.find(row=>Number(row.month)===i+1)?.orders || 0);
  const nowWib = new Date(Date.now()+7*3600000);
  const currentYear = nowWib.getUTCFullYear();
  const currentMonth = nowWib.getUTCMonth();
  const max = Math.max(1, ...revenue);
  const chartPoints = revenue.map((value,i) => {
    const future=Number(month.slice(0,4))>currentYear || (Number(month.slice(0,4))===currentYear && i>currentMonth);
    return {x:24+i*(552/11),y:18+(1-value/max)*132,value,future};
  });
  const chartPath=chartPoints.filter(point=>!point.future).map((point,i)=>`${i?'L':'M'} ${point.x} ${point.y}`).join(' ');
  const heatMax = Math.max(1, ...(view?.heat.map(h => h.count) || []));
  const share = s?.orders ? s.completed / s.orders : 0;
  const web = view?.channels.find(c => c.source === 'WEB')?.count || 0;
  const wa = view?.channels.find(c => c.source === 'WHATSAPP')?.count || 0;
  const activeMonth = preview ?? selected;
  const exportExcel = async () => {
    if (!view || exportStart > exportEnd) return;
    setExporting(true);
    try {
      const report=await request(`/admin/dashboard/export?startDate=${exportStart}&endDate=${exportEnd}&source=${source}&branchId=${exportBranchId}`, {headers:{Authorization:`Bearer ${token}`}}) as any;
      const blob=await createReportWorkbook(report, new Date().toISOString());
      const url=URL.createObjectURL(blob); const link=document.createElement('a');
      link.href=url; link.download=`sambal-joelid-dashboard-${exportStart}-to-${exportEnd}-${source.toLowerCase()}.xlsx`;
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
      <label className="cb-branch-filter">Cabang <select value={branchId} onChange={event=>setBranchId(event.target.value)}><option value="ALL">Semua cabang</option>{branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
      <div className="cb-segments" role="group" aria-label="Sumber pesanan">{channels.map(([id,label])=><button key={id} aria-pressed={source===id} onClick={()=>setSource(id)}>{label}</button>)}</div>
      <details className="cb-period-picker" onKeyDown={event=>{if(event.key==='Escape')event.currentTarget.open=false;}} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;}}>
        <summary onClick={()=>setCalendarYear(Number(month.slice(0,4)))}>Periode dashboard: {months[Number(month.slice(5))-1]} {month.slice(0,4)} · WIB <span aria-hidden="true">▾</span></summary>
        <div className="cb-month-calendar" aria-label="Pilih periode dashboard">
          <div className="cb-calendar-year"><button type="button" aria-label="Tahun sebelumnya" disabled={calendarYear<=2000} onClick={()=>setCalendarYear(year=>year-1)}>‹</button><strong>{calendarYear}</strong><button type="button" aria-label="Tahun berikutnya" disabled={calendarYear>=currentYear} onClick={()=>setCalendarYear(year=>year+1)}>›</button></div>
          <div className="cb-calendar-months">{months.map((label,index)=>{const value=`${calendarYear}-${String(index+1).padStart(2,'0')}`;return <button key={label} type="button" aria-pressed={month===value} disabled={value>today.slice(0,7)} onClick={event=>{setMonth(value);setSelected(index);setPreview(null);setHeatSelection(null);const picker=event.currentTarget.closest('details');if(picker){picker.open=false;picker.querySelector('summary')?.focus();}}}>{label}</button>;})}</div>
        </div>
      </details>
      <button className="cb-export" disabled={!view || loading || !!error} onClick={()=>{setExportBranchId(branchId);setExportOpen(true);}}><FileSpreadsheet size={16}/> Ekspor Excel</button>
    </div>
    {exportOpen && <div className="cb-export-backdrop" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setExportOpen(false);}}><section className="cb-export-dialog" role="dialog" aria-modal="true" aria-labelledby="cb-export-title"><header><div><span className="cb-card-kicker">LAPORAN EXCEL</span><h2 id="cb-export-title">Pilih periode ekspor</h2><p>Rentang tanggal menggunakan zona waktu WIB.</p></div><button type="button" aria-label="Tutup" onClick={()=>setExportOpen(false)}>×</button></header><div className="cb-export-presets"><button type="button" onClick={()=>{setExportStart(monthStart);setExportEnd(today);}}>Bulan ini</button><button type="button" onClick={()=>{const d=new Date(Date.now()+7*3600000);d.setUTCDate(0);setExportStart(`${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}-01`);setExportEnd(d.toISOString().slice(0,10));}}>Bulan lalu</button><button type="button" onClick={()=>{const d=new Date(Date.now()+7*3600000);d.setUTCDate(d.getUTCDate()-29);setExportStart(d.toISOString().slice(0,10));setExportEnd(today);}}>30 hari</button></div><div className="cb-export-dates"><label>Cabang<select value={exportBranchId} onChange={event=>setExportBranchId(event.target.value)}><option value="ALL">Semua cabang</option>{branches.map(branch=><option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label><label>Dari tanggal<input type="date" value={exportStart} max={exportEnd} onChange={event=>setExportStart(event.target.value)} /></label><label>Sampai tanggal<input type="date" value={exportEnd} min={exportStart} max={today} onChange={event=>setExportEnd(event.target.value)} /></label></div><p className="cb-export-scope">Kanal: {source==='ALL'?'Semua':source==='WEB'?'Website':'WhatsApp'} · Ekspor mencakup ringkasan, pesanan, item, dan keluhan.</p><footer><button type="button" className="cb-export-cancel" onClick={()=>setExportOpen(false)}>Batal</button><button type="button" className="cb-export" disabled={!exportStart || !exportEnd || exportStart>exportEnd || exportEnd>today || exporting} onClick={async()=>{await exportExcel();setExportOpen(false);}}><FileSpreadsheet size={16}/>{exporting?'Menyiapkan Excel…':'Unduh Excel'}</button></footer></section></div>}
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
      <article className="cb-card cb-revenue"><header><div><span className="cb-card-kicker">TREN TAHUNAN</span><h2>Nilai pesanan selesai</h2><p>Rekap bulanan · {branchId==='ALL'?'Semua cabang':branches.find(branch=>branch.id===branchId)?.name} · tanggal pesanan masuk</p></div><span className="cb-year">{month.slice(0,4)} <i>IDR</i></span></header>
        <div className="cb-chart-value" aria-live="polite"><strong>{view ? money(revenue[activeMonth]) : '—'}</strong><span>{months[activeMonth]} {month.slice(0,4)} <b>·</b> {counts[activeMonth]} pesanan</span></div>
        <div className="cb-line-chart" onMouseLeave={()=>setPreview(null)}>
          <svg viewBox="0 0 600 180" role="img" aria-label="Grafik garis nilai pesanan selesai per bulan">
            {[18,62,106,150].map(y=><line key={y} x1="24" x2="576" y1={y} y2={y} className="cb-line-grid"/>)}
            {chartPath&&<motion.path d={chartPath} className="cb-line-path" initial={reduce?false:{pathLength:0}} animate={{pathLength:1}} transition={{duration:.8}}/>}
            {chartPoints.map((point,i)=>point.future?null:<circle key={months[i]} cx={point.x} cy={point.y} r={i===activeMonth?5:3.5} className={i===activeMonth?'active':''}/>)}
          </svg>
          <div className="cb-line-actions" onPointerMove={(event:PointerEvent<HTMLDivElement>)=>{const rect=event.currentTarget.getBoundingClientRect();const index=Math.max(0,Math.min(11,Math.floor((event.clientX-rect.left)/rect.width*12)));if(!chartPoints[index]!.future)setPreview(index);}} onPointerLeave={()=>setPreview(null)}>{months.map((label,i)=><button key={label} type="button" className={`${i===selected?'selected':''} ${chartPoints[i]!.future?'future':''}`} aria-pressed={i===selected} aria-label={`${label}: ${chartPoints[i]!.future?'belum berlangsung':money(revenue[i]!)}`} onFocus={()=>setPreview(i)} onBlur={()=>setPreview(null)} onClick={()=>{if(!chartPoints[i]!.future){setSelected(i);setPreview(null);}}} disabled={chartPoints[i]!.future}><span>{label}</span></button>)}</div>
        </div>
        <div className="cb-chart-foot"><span><i/> Nilai pesanan selesai</span><span>Bulan berjalan belum lengkap · bulan mendatang tidak diplot</span></div>
      </article>
      <article className="cb-card cb-heat"><header><div><span className="cb-card-kicker">WAKTU PESANAN</span><h2>Kapan pesanan masuk?</h2><p>Distribusi pesanan berdasarkan hari dan jam · WIB · {months[Number(month.slice(5))-1]} {month.slice(0,4)}</p></div><span className="cb-heat-legend">RENDAH <i/> TINGGI</span></header>
        {view?.heat.some(item=>item.count>0) ? <><div className="cb-heat-grid"><span/>{days.map(d=><small key={d}>{d}</small>)}{slots.map((slot,r)=><div className="cb-heat-row" key={slot}><small>{slot}</small>{days.map((day,c)=>{const count=view?.heat.find(h=>h.day===c && h.slot===r)?.count || 0; return <button key={day} type="button" aria-pressed={heatSelection?.day===c&&heatSelection?.slot===r} aria-label={`${day} ${slot} WIB: ${count} pesanan`} title={`${day} ${slot} WIB: ${count} pesanan`} style={{'--cb-heat':`${count?18+count/heatMax*82:0}%` } as CSSProperties} onClick={()=>setHeatSelection({day:c,slot:r,count})}>{count || <span aria-hidden="true">·</span>}</button>;})}</div>)}</div><div className="cb-heat-summary"><span><b>Hari tersibuk</b>{days[view.heat.reduce((best,item)=>view.heat.filter(x=>x.day===item.day).reduce((sum,x)=>sum+x.count,0)>view.heat.filter(x=>x.day===best).reduce((sum,x)=>sum+x.count,0)?item.day:best,0)]}</span><span><b>Jam tersibuk</b>{slots[(view.heat.reduce((best,item)=>item.count>(view.heat.find(x=>x.slot===best)?.count||0)?item.slot:best,0))]}</span><span><b>Pesanan di sel terpilih</b>{heatSelection ? `${days[heatSelection.day]} · ${slots[heatSelection.slot]} · ${heatSelection.count}` : 'Pilih sel pada heatmap'}</span></div></> : <div className="cb-heat-empty"><strong>Belum ada pola pesanan</strong><p>Data waktu pesanan akan muncul setelah ada pesanan pada periode ini.</p></div>}
      </article>
      <article className="cb-card cb-sources"><header><div><span className="cb-card-kicker">ASAL PESANAN</span><h2>Kanal pemesanan</h2><p>Komposisi bulan terpilih</p></div></header><div className="cb-donut-layout"><div><strong className="cb-total">{s?.orders ?? '—'}</strong><p>Total pesanan</p><ul><li><i/>Website <b>{web}</b></li><li><i/>WhatsApp <b>{wa}</b></li></ul></div><div className="cb-donut" role="img" aria-label={`Website ${web}, WhatsApp ${wa}`} style={{background:s?.orders ? `conic-gradient(var(--cb-red) ${web/s.orders*100}%, var(--cb-green) 0)` : 'var(--cb-line)'}}><span><b>{s?.orders ? `${Math.round(wa/s.orders*100)}%` : '—'}</b><small>WhatsApp</small></span></div></div></article>
      {branchId==='ALL'&&view?.branches?.length ? <article className="cb-card cb-branches"><header><div><span className="cb-card-kicker">PERBANDINGAN CABANG</span><h2>Ringkasan per cabang</h2><p>Pesanan dan nilai pesanan selesai pada {months[Number(month.slice(5))-1]}</p></div></header><div>{view.branches.map(branch=><button key={branch.id} type="button" onClick={()=>setBranchId(branch.id)}><span>{branch.name}</span><b>{branch.orders} pesanan</b><strong>{money(branch.revenue)}</strong></button>)}</div></article>:null}
      <article className="cb-card cb-forecast"><header><div><span className="cb-card-kicker">PERKIRAAN 7 HARI</span><h2>Perkiraan jumlah pesanan</h2><p>Berdasarkan hari yang sama minggu lalu · bukan target penjualan</p></div><span className="cb-forecast-tag">UJI HISTORIS</span></header>
        {view?.forecast.available ? <><div className="cb-forecast-list">{view.forecast.predictions?.map(day=><div key={day.day}><time>{new Date(`${day.day}T12:00:00`).toLocaleDateString('id-ID',{weekday:'short',day:'numeric',month:'short'})}</time><strong>{day.orders} pesanan</strong><span>rentang {day.low}–{day.high}</span></div>)}</div><p className="cb-forecast-note">{view.forecast.notice} Galat historis mingguan: {view.forecast.backtest?.mae.toFixed(1)} pesanan/hari.</p></> : <div className="cb-forecast-empty"><strong>Belum layak ditampilkan</strong><p>{view?.forecast.reason || 'Memuat pemeriksaan riwayat.'} Data tercatat: {view?.forecast.observedDays ?? 0} hari kalender.</p></div>}
      </article>
    </div>
    <footer className="cb-footer"><span role="status">{loading ? 'Memperbarui data…' : !s?.orders && !error ? 'Belum ada pesanan pada periode ini.' : 'Angka dirangkum dari pesanan dan keluhan tercatat.'}</span><span>{view && `Diperbarui ${new Date(view.generatedAt).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta'})} WIB`}</span></footer>
  </section>;
}
