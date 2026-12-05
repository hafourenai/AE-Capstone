// Calendar boundaries are WIB. Revenue is completed order value, not payment receipts.
export function dashboardSummary(db, { month, source = 'ALL' }) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 2000 || Number(month.slice(0, 4)) > 9998) throw new Error('Periode tidak valid');
  if (!['ALL', 'WEB', 'WHATSAPP'].includes(source)) throw new Error('Sumber tidak valid');
  const params = { month, source };
  const scope = "(@source = 'ALL' OR source = @source)";
  const period = "strftime('%Y-%m', created_at, '+7 hours') = @month";
  const stats = db.prepare(`SELECT COUNT(*) AS orders,
    COALESCE(SUM(CASE WHEN status IN ('NEW','CONFIRMED','PROCESSING') THEN total_amount ELSE 0 END),0) AS activeValue,
    COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN total_amount ELSE 0 END),0) AS revenue,
    COALESCE(SUM(status = 'COMPLETED'),0) AS completed,
    COALESCE(SUM(status = 'CANCELLED'),0) AS cancelled
    FROM customer_orders WHERE ${scope} AND ${period}`).get(params);
  stats.units = db.prepare(`SELECT COALESCE(SUM(i.quantity),0) AS n FROM customer_order_items i JOIN customer_orders o ON o.id=i.order_id WHERE ${scope} AND strftime('%Y-%m', o.created_at, '+7 hours') = @month AND o.status='COMPLETED'`).get(params).n;
  stats.complaints = db.prepare(`SELECT COUNT(*) AS n FROM customer_complaints WHERE ${scope} AND ${period}`).get(params).n;
  const monthly = db.prepare(`SELECT strftime('%m',created_at,'+7 hours') AS month, COUNT(*) AS orders,
    COALESCE(SUM(CASE WHEN status='COMPLETED' THEN total_amount ELSE 0 END),0) AS revenue
    FROM customer_orders WHERE ${scope} AND strftime('%Y',created_at,'+7 hours')=substr(@month,1,4) GROUP BY month`).all(params);
  const heat = db.prepare(`SELECT (CAST(strftime('%w',created_at,'+7 hours') AS INTEGER)+6)%7 AS day,
    CAST(strftime('%H',created_at,'+7 hours') AS INTEGER)/6 AS slot, COUNT(*) AS count
    FROM customer_orders WHERE ${scope} AND ${period} GROUP BY day,slot`).all(params);
  const channels = db.prepare(`SELECT source, COUNT(*) AS count FROM customer_orders WHERE ${scope} AND ${period} GROUP BY source`).all(params);
  return { month, source, stats, monthly, heat, channels, generatedAt: new Date().toISOString() };
}
