export function dashboardRangeReport(db, { startDate, endDate, source = 'ALL', branchId = 'ALL' }) {
  const valid = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0,10) === value;
  if (!valid(startDate) || !valid(endDate) || startDate > endDate) throw new Error('Rentang tanggal tidak valid');
  if (!['ALL','WEB','WHATSAPP'].includes(source)) throw new Error('Sumber tidak valid');
  if (branchId !== 'ALL' && !db.prepare('SELECT 1 FROM branches WHERE id=?').get(branchId)) throw new Error('Cabang tidak valid');
  const params={startDate,endDate,source,branchId};
  const scope="(@source='ALL' OR source=@source) AND (@branchId='ALL' OR branch_id=@branchId)";
  const within="date(created_at,'+7 hours') BETWEEN @startDate AND @endDate";
  const branchName = branchId === 'ALL' ? 'Semua cabang' : db.prepare('SELECT name FROM branches WHERE id=?').get(branchId)?.name || 'Tanpa cabang';
  const stats=db.prepare(`SELECT COUNT(*) AS orders,COALESCE(SUM(CASE WHEN status IN ('NEW','CONFIRMED','PROCESSING') THEN total_amount ELSE 0 END),0) AS activeValue,COALESCE(SUM(CASE WHEN status='COMPLETED' THEN total_amount ELSE 0 END),0) AS revenue,COALESCE(SUM(status='COMPLETED'),0) AS completed,COALESCE(SUM(status='CANCELLED'),0) AS cancelled FROM customer_orders WHERE ${scope} AND ${within}`).get(params);
  stats.units=0; stats.complaints=0;
  const orders=db.prepare(`SELECT o.id,o.reference_number AS reference,o.customer_name AS customer,o.customer_phone AS phone,o.status,o.source,o.branch_id AS branchId,b.name AS branchName,o.total_amount AS total,o.created_at AS createdAt FROM customer_orders o LEFT JOIN branches b ON b.id=o.branch_id WHERE (@source='ALL' OR o.source=@source) AND (@branchId='ALL' OR o.branch_id=@branchId) AND date(o.created_at,'+7 hours') BETWEEN @startDate AND @endDate ORDER BY o.created_at,o.id`).all(params);
  const items=db.prepare(`SELECT i.order_id AS orderId,i.menu_name_snapshot AS menu,i.unit_price_snapshot AS unitPrice,i.quantity,i.subtotal FROM customer_order_items i JOIN customer_orders o ON o.id=i.order_id WHERE (@source='ALL' OR o.source=@source) AND (@branchId='ALL' OR o.branch_id=@branchId) AND date(o.created_at,'+7 hours') BETWEEN @startDate AND @endDate ORDER BY i.order_id,i.id`).all(params);
  const byOrder=new Map(orders.map(order=>[order.id,{...order,items:[]} ]));
  for(const item of items) byOrder.get(item.orderId)?.items.push(item);
  const complaints=db.prepare(`SELECT reference_number AS reference,customer_name AS customer,customer_phone AS phone,description,status,source,created_at AS createdAt FROM customer_complaints WHERE (@source='ALL' OR source=@source) AND (@branchId='ALL' OR branch_id=@branchId) AND date(created_at,'+7 hours') BETWEEN @startDate AND @endDate ORDER BY created_at`).all(params);
  stats.complaints=complaints.length;
  stats.units=items.reduce((sum,item)=>sum+(byOrder.get(item.orderId)?.status==='COMPLETED' ? item.quantity : 0),0);
  stats.complaints=complaints.length;
  return {startDate,endDate,source,branchId,branchName,stats,orders:[...byOrder.values()],complaints};
}

// Calendar boundaries are WIB. Revenue is completed order value, not payment receipts.
export function dashboardSummary(db, { month, source = 'ALL', branchId = 'ALL' }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 2000 || Number(month.slice(0, 4)) > 9998) throw new Error('Periode tidak valid');
  if (!['ALL', 'WEB', 'WHATSAPP'].includes(source)) throw new Error('Sumber tidak valid');
  if (branchId !== 'ALL' && !db.prepare('SELECT 1 FROM branches WHERE id=?').get(branchId)) throw new Error('Cabang tidak valid');
  const params = { month, source, branchId };
  const scope = "(@source = 'ALL' OR source = @source) AND (@branchId = 'ALL' OR branch_id = @branchId)";
  const period = "strftime('%Y-%m', created_at, '+7 hours') = @month";
  const stats = db.prepare(`SELECT COUNT(*) AS orders,
    COALESCE(SUM(CASE WHEN status IN ('NEW','CONFIRMED','PROCESSING') THEN total_amount ELSE 0 END),0) AS activeValue,
    COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN total_amount ELSE 0 END),0) AS revenue,
    COALESCE(SUM(status = 'COMPLETED'),0) AS completed,
    COALESCE(SUM(status = 'CANCELLED'),0) AS cancelled
    FROM customer_orders WHERE ${scope} AND ${period}`).get(params);
  stats.units = db.prepare(`SELECT COALESCE(SUM(i.quantity),0) AS n FROM customer_order_items i JOIN customer_orders o ON o.id=i.order_id WHERE (@source='ALL' OR o.source=@source) AND (@branchId='ALL' OR o.branch_id=@branchId) AND strftime('%Y-%m', o.created_at, '+7 hours') = @month AND o.status='COMPLETED'`).get(params).n;
  stats.complaints = db.prepare(`SELECT COUNT(*) AS n FROM customer_complaints WHERE ${scope} AND ${period}`).get(params).n;
  const monthly = db.prepare(`SELECT strftime('%m',created_at,'+7 hours') AS month, COUNT(*) AS orders,
    COALESCE(SUM(CASE WHEN status='COMPLETED' THEN total_amount ELSE 0 END),0) AS revenue
    FROM customer_orders WHERE ${scope} AND strftime('%Y',created_at,'+7 hours')=substr(@month,1,4) GROUP BY month`).all(params);
  const branches = branchId === 'ALL' ? db.prepare(`SELECT b.id,b.name,COUNT(o.id) AS orders,COALESCE(SUM(CASE WHEN o.status='COMPLETED' THEN o.total_amount ELSE 0 END),0) AS revenue FROM branches b LEFT JOIN customer_orders o ON o.branch_id=b.id AND (@source='ALL' OR o.source=@source) AND strftime('%Y-%m',o.created_at,'+7 hours')=@month WHERE b.active=1 GROUP BY b.id,b.name ORDER BY b.name`).all(params) : [];
  const heat = db.prepare(`SELECT (CAST(strftime('%w',created_at,'+7 hours') AS INTEGER)+6)%7 AS day,
    CAST(strftime('%H',created_at,'+7 hours') AS INTEGER)/6 AS slot, COUNT(*) AS count
    FROM customer_orders WHERE ${scope} AND ${period} GROUP BY day,slot`).all(params);
  const channels = db.prepare(`SELECT source, COUNT(*) AS count FROM customer_orders WHERE ${scope} AND ${period} GROUP BY source`).all(params);
  const dailyRows = db.prepare(`SELECT date(created_at,'+7 hours') AS day, COUNT(*) AS orders,
    COALESCE(SUM(CASE WHEN status='COMPLETED' THEN total_amount ELSE 0 END),0) AS completedValue
    FROM customer_orders WHERE ${scope} AND date(created_at,'+7 hours') >= date('now','+7 hours','-365 days')
      AND date(created_at,'+7 hours') < date('now','+7 hours') GROUP BY day ORDER BY day`).all(params);
  const firstObserved = db.prepare(`SELECT MIN(date(created_at,'+7 hours')) AS day FROM customer_orders WHERE ${scope}`).get(params).day;
  const trackingStart = db.prepare("SELECT value FROM business_settings WHERE key='dashboard_tracking_start'").get()?.value;
  if (!trackingStart) db.prepare("INSERT OR IGNORE INTO business_settings(key,value) VALUES ('dashboard_tracking_start', date('now','+7 hours'))").run();
  const observedStart = trackingStart || db.prepare("SELECT value FROM business_settings WHERE key='dashboard_tracking_start'").get()?.value;
  const daily = new Map(dailyRows.map(row=>[row.day,row]));
  const end = new Date(Date.now()+7*3600000); end.setUTCHours(0,0,0,0); end.setUTCDate(end.getUTCDate()-1);
  const earliest = new Date(Date.now()+7*3600000); earliest.setUTCHours(0,0,0,0); earliest.setUTCDate(earliest.getUTCDate()-364);
  const coverageStart = observedStart ? new Date(`${observedStart}T00:00:00Z`) : earliest;
  const firstData = firstObserved ? new Date(`${firstObserved}T00:00:00Z`) : end;
  const start = coverageStart > earliest ? coverageStart : earliest;
  const historyComplete = firstData !== null && firstData <= start && start <= coverageStart && coverageStart >= earliest;
  const series=[];
  for(let d=new Date(start);d<=end;d.setUTCDate(d.getUTCDate()+1)) { const key=d.toISOString().slice(0,10); series.push({day:key,...(daily.get(key)||{orders:0,completedValue:0})}); }
  const forecast=buildForecast(series, { historyComplete });
  return { month, source, branchId, stats, monthly, heat, channels, branches, generatedAt: new Date().toISOString(), forecast };
}

// Only emits estimates if we have enough calendar history. Weekly seasonal-naive forecast
// is validated on rolling one-week holdouts against a 7-day moving-average baseline.
export function buildForecast(series, { historyComplete = true } = {}) {
  if (!historyComplete) return { available:false, reason:'Riwayat dimulai sebelum pencatatan dashboard ini; hari tanpa pesanan belum bisa dibedakan dari hari yang belum terekam.', observedDays:series.length, method:'weekly-seasonal-naive' };
  const observed = series.filter(day=>day.observed !== false);
  const n=observed.length;
  if(n<84) return { available:false, reason:'Perlu minimal 12 minggu kalender dengan pencatatan lengkap.', observedDays:n, method:'weekly-seasonal-naive' };
  const recent=observed.slice(-84);
  const nonzero=recent.filter(day=>day.orders>0).length;
  if(nonzero<24) return { available:false, reason:'Riwayat pesanan masih terlalu jarang untuk mengukur pola mingguan.', observedDays:n, method:'weekly-seasonal-naive' };
  const map=new Map(observed.map(day=>[day.day,day.orders]));
  const errors=[];
  for(let i=Math.max(28,n-56);i+7<n;i++) for(let h=0;h<7;h++) {
    const actual=observed[i+h].orders;
    const seasonal=observed[i+h-7].orders;
    const baseline=observed.slice(Math.max(0,i+h-7),i+h).reduce((sum,d)=>sum+d.orders,0)/Math.min(7,i+h);
    errors.push({actual,seasonal,baseline});
  }
  if(errors.length<28) return {available:false,reason:'Belum cukup data untuk menguji kualitas perkiraan.',observedDays:n,method:'weekly-seasonal-naive'};
  const mae=(key)=>errors.reduce((sum,e)=>sum+Math.abs(e.actual-e[key]),0)/errors.length;
  const modelMae=mae('seasonal'), baselineMae=mae('baseline');
  if(!Number.isFinite(modelMae)||modelMae>=baselineMae) return {available:false,reason:'Pola mingguan belum lebih andal daripada rata-rata sederhana.',observedDays:n,method:'weekly-seasonal-naive',backtest:{mae:modelMae,baselineMae}};
  const recentErrors=errors.slice(-28).map(e=>Math.abs(e.actual-e.seasonal)).sort((a,b)=>a-b);
  const band=Math.max(1,recentErrors[Math.floor(recentErrors.length*.9)]||1);
  const last=new Date(`${observed[n-1].day}T00:00:00Z`);
  const predictions=[];
  for(let h=1;h<=7;h++) {
    const target=new Date(last); target.setUTCDate(last.getUTCDate()+h);
    const key=target.toISOString().slice(0,10), prior=new Date(target); prior.setUTCDate(target.getUTCDate()-7);
    const estimate=map.get(prior.toISOString().slice(0,10)) ?? 0;
    predictions.push({day:key,orders:estimate,low:Math.max(0,estimate-band),high:estimate+band});
  }
  return {available:true,method:'weekly-seasonal-naive',observedDays:n,backtest:{mae:modelMae,baselineMae},predictions,updatedAt:new Date().toISOString(),target:'jumlah pesanan',notice:'Perkiraan eksperimental, bukan jaminan; hanya kanal pesanan tercatat.'};
}
