import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpDown, BrainCircuit, Check, Copy, ExternalLink, Headphones, LayoutDashboard, LogOut, MessageCircle, Moon, Monitor, RotateCcw, Settings, ShoppingCart, Sun, Wifi } from 'lucide-react';
import { request } from '../api/client.js';
import { currency, formatDateTime } from '../utils/format.js';
import { ORDER_TRANSITIONS, COMPLAINT_TRANSITIONS, ORDER_ACTION_LABELS, COMPLAINT_ACTION_LABELS, ADMIN_STATUS_LABELS } from '../utils/status.js';
import { useAdminRealtime } from '../hooks/useAdminRealtime.js';
import { useAdminTheme } from '../hooks/useAdminTheme.js';
import WhatsAppChat from '../components/WhatsAppChat.jsx';
import SourceBadge from '../components/SourceBadge.jsx';
import CorbelDashboard from '../components/ui/corbel-sales-dashboard';
import CatalogSettings from './CatalogSettings.jsx';
import BotEvaluation from './BotEvaluation.jsx';
import PaymentVerificationPanel from '../components/admin/PaymentVerificationPanel.jsx';

export default function AdminSession({ token, onLogout }) {
  const [kind, setKind] = useState('dashboard');
  const [themeMode, setThemeMode] = useState(() => {
    const stored = localStorage.getItem('admin-theme');
    return ['light', 'dark', 'system'].includes(stored) ? stored : 'system';
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const effectiveTheme = themeMode === 'system' ? (systemDark ? 'dark' : 'light') : themeMode;
  const [data, setData] = useState([]);
  const [dashboardRevision, setDashboardRevision] = useState(0);
  const [health, setHealth] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [chatConv, setChatConv] = useState(null);
  const [saving, setSaving] = useState(false);
  const [branches, setBranches] = useState([]);
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterBranch, setFilterBranch] = useState('ALL');
  const [filterDatePreset, setFilterDatePreset] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortOrder, setSortOrder] = useState('DESC');
  const [loading, setLoading] = useState(false);
  const [statusNoteDraft, setStatusNoteDraft] = useState('');
  const [notifyCustomer, setNotifyCustomer] = useState(true);
  const [cancelPrompt, setCancelPrompt] = useState(null);
  const [statusNotice, setStatusNotice] = useState(null);
  const [copiedTrackUrl, setCopiedTrackUrl] = useState(false);
  const loadSequence = useRef(0);
  const openDetailRef = useRef({ kind: 'dashboard', id: null });

  useEffect(() => {
    openDetailRef.current = { kind, id: detail?.id ?? null };
  }, [kind, detail?.id]);

  useAdminTheme(themeMode, setSystemDark);

  useEffect(() => {
    request('/public/branches').then(setBranches).catch(() => {});
  }, []);

  const load = useCallback(() => {
    if (!token) return;
    if (kind === 'settings' || kind === 'evaluation') return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError('');
    if (kind === 'dashboard') {
      setDashboardRevision(value => value + 1);
      setLoading(false);
      request('/admin/integrations/health', { headers: { Authorization: `Bearer ${token}` } })
        .then(value => { if (sequence === loadSequence.current) setHealth(value); })
        .catch(e => {
          if (sequence !== loadSequence.current) return;
          if (e.status === 401) onLogout();
          else setHealth(e.payload || { waha: 'OFFLINE', message: e.message });
        });
      return;
    }
    const endpoint = kind === 'whatsapp' ? '/admin/whatsapp/conversations' : `/admin/${kind}`;
    request(endpoint, { headers: { Authorization: `Bearer ${token}` } })
      .then(x => { if (sequence === loadSequence.current) setData(x.data || x); })
      .catch(e => {
        if (sequence !== loadSequence.current) return;
        if (e.status === 401) onLogout();
        else setError(e.message);
      })
      .finally(() => { if (sequence === loadSequence.current) setLoading(false); });
  }, [token, kind, onLogout]);

  useEffect(() => {
    load();
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', refresh);
    return () => { loadSequence.current += 1; document.removeEventListener('visibilitychange', refresh); };
  }, [load]);

  const realtimeConnected = useAdminRealtime(token, load, openDetailRef, setDetail, onLogout);

  // Reset data dan detail saat berpindah tab
  const switchKind = (next) => {
    loadSequence.current += 1;
    setKind(next);
    setDetail(null);
    setChatConv(null);
    setData([]);
    setCancelPrompt(null);
    setStatusNotice(null);
    setStatusNoteDraft('');
    resetFilters();
    setError('');
  };

  const resetFilters = () => {
    setFilterStatus('ALL');
    setFilterBranch('ALL');
    setFilterDatePreset('ALL');
    setStartDate('');
    setEndDate('');
    setSortOrder('DESC');
  };

  const statusOptions = kind === 'orders'
    ? ['NEW', 'CONFIRMED', 'PROCESSING', 'COMPLETED', 'CANCELLED']
    : kind === 'complaints'
    ? ['NEW', 'IN_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']
    : [];

  const statusLabel = value => ADMIN_STATUS_LABELS[value] || value;

  const open = async (id) => {
    try {
      setError('');
      setCancelPrompt(null);
      setStatusNotice(null);
      const endpoint = kind === 'whatsapp'
        ? `/admin/whatsapp/conversations/${id}`
        : `/admin/${kind}/${id}`;
      const result = await request(endpoint, { headers: { Authorization: `Bearer ${token}` } });
      setDetail(result);
      setStatusNoteDraft(result.status_note || '');
      setNotifyCustomer(true);
      setChatConv(null);
    } catch (e) {
      setError(e.message);
    }
  };

  const submitStatusTransition = async (nextStatus, noteText = statusNoteDraft, sendWa = notifyCustomer) => {
    if (!detail || kind === 'whatsapp') return;
    const previous = detail;
    try {
      setError('');
      setStatusNotice(null);
      setSaving(true);
      const res = await request(`/admin/${kind}/${detail.id}/status`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          status: nextStatus,
          note: noteText,
          notifyCustomer: sendWa,
        }),
      });
      setDetail(curr => (curr && curr.id === detail.id ? {
        ...curr,
        status: res.status,
        status_note: res.statusNote ?? null,
        history: res.history || curr.history,
        allowedTransitions: res.allowedTransitions || [],
        trackingUrl: res.trackingUrl || curr.trackingUrl,
      } : curr));
      setStatusNoteDraft(res.statusNote || '');
      setCancelPrompt(null);
      if (res.notification?.sent) {
        setStatusNotice({ type: 'success', text: 'Status diperbarui & notifikasi WhatsApp terkirim ke pelanggan.' });
      } else if (res.notification?.skipped) {
        setStatusNotice({ type: 'info', text: 'Status berhasil diperbarui (tanpa notifikasi WhatsApp).' });
      } else {
        setStatusNotice({
          type: 'warn',
          text: `Status diperbarui, tetapi notifikasi WhatsApp tidak terkirim (${res.notification?.reason || 'WAHA tidak aktif'}).`,
        });
      }
      load();
    } catch (changeError) {
      setDetail(previous);
      setError(changeError.message);
    } finally {
      setSaving(false);
    }
  };

  const change = async (e) => {
    const value = e.target.value;
    const previous = detail;
    try {
      setError('');
      setSaving(true);
      setDetail({ ...detail, state: value });
      await request(`/admin/whatsapp/conversations/${detail.id}/state`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ state: value }),
      });
      load();
    } catch (changeError) {
      setDetail(previous);
      setError(changeError.message);
    } finally {
      setSaving(false);
    }
  };

  const confirmPayment = async () => {
    if (!detail || kind !== 'orders') return;
    const previous = detail;
    try {
      setError('');
      setStatusNotice(null);
      setSaving(true);
      await request(`/admin/orders/${detail.id}/confirm-payment`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setStatusNotice({ type: 'success', text: 'Pembayaran berhasil dikonfirmasi! Notifikasi telah dikirim ke pelanggan.' });
      await loadDetail(detail.id);
      load();
    } catch (err) {
      setDetail(previous);
      setError(err.message || 'Gagal mengkonfirmasi pembayaran');
    } finally {
      setSaving(false);
    }
  };

  const rejectPayment = async () => {
    if (!detail || kind !== 'orders') return;
    const previous = detail;
    try {
      setError('');
      setStatusNotice(null);
      setSaving(true);
      await request(`/admin/orders/${detail.id}/reject-payment`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setStatusNotice({ type: 'warn', text: 'Pembayaran ditolak dan pesanan dibatalkan.' });
      await loadDetail(detail.id);
      load();
    } catch (err) {
      setDetail(previous);
      setError(err.message || 'Gagal menolak pembayaran');
    } finally {
      setSaving(false);
    }
  };

  const filteredData = useMemo(() => {
    if (kind === 'whatsapp' || kind === 'dashboard') return data;
    let list = [...data];
    if (filterStatus !== 'ALL') list = list.filter(item => (item.status || item.state) === filterStatus);
    if (filterBranch !== 'ALL') list = list.filter(item => String(item.branch_id) === String(filterBranch));
    if (filterDatePreset !== 'ALL') {
      const now = new Date();
      list = list.filter(item => {
        if (!item.created_at) return true;
        const d = new Date(item.created_at.includes('T') ? item.created_at : item.created_at.replace(' ', 'T') + 'Z');
        const itemDate = !isNaN(d.getTime()) ? d : new Date(item.created_at);
        if (filterDatePreset === 'TODAY') return itemDate.toDateString() === now.toDateString();
        if (filterDatePreset === '7DAYS') return itemDate >= new Date(now - 7 * 86400000);
        if (filterDatePreset === '30DAYS') return itemDate >= new Date(now - 30 * 86400000);
        if (filterDatePreset === 'CUSTOM') {
          if (startDate) { const s = new Date(startDate); s.setHours(0, 0, 0, 0); if (itemDate < s) return false; }
          if (endDate) { const en = new Date(endDate); en.setHours(23, 59, 59, 999); if (itemDate > en) return false; }
        }
        return true;
      });
    }
    list.sort((a, b) => {
      const t = v => { if (!v) return 0; const d = new Date(v.includes('T') ? v : v.replace(' ', 'T') + 'Z'); return !isNaN(d.getTime()) ? d.getTime() : 0; };
      return sortOrder === 'ASC' ? t(a.created_at) - t(b.created_at) || a.id - b.id : t(b.created_at) - t(a.created_at) || b.id - a.id;
    });
    return list;
  }, [data, kind, filterStatus, filterBranch, filterDatePreset, startDate, endDate, sortOrder]);

  const hasActiveFilters = filterStatus !== 'ALL' || filterBranch !== 'ALL' || filterDatePreset !== 'ALL' || startDate || endDate || sortOrder !== 'DESC';
  const title = kind === 'dashboard' ? 'Dashboard' : kind === 'orders' ? 'Pesanan' : kind === 'complaints' ? 'Keluhan' : kind === 'settings' ? 'Pengaturan Bot' : kind === 'evaluation' ? 'Evaluasi Bot' : 'Percakapan WhatsApp';
  const subtitle = {
    dashboard: 'Ringkasan penjualan dan aktivitas cabang.',
    orders: 'Tinjau pesanan dan perbarui status pelanggan.',
    complaints: 'Tindak lanjuti keluhan dan catat penyelesaiannya.',
    whatsapp: 'Kelola percakapan dan pendampingan pelanggan.',
    settings: 'Kelola menu, cabang, dan informasi bot.',
    evaluation: 'Tinjau pesan dan ajarkan respons yang tepat.',
  }[kind];
  const newCount = data.filter(item => ['NEW', 'WAITING_ADMIN'].includes(item.status || item.state)).length;
  const activeCount = data.filter(item => ['CONFIRMED', 'PROCESSING', 'IN_REVIEW', 'IN_PROGRESS', 'ADMIN_ACTIVE'].includes(item.status || item.state)).length;

  return (
    <section className="admin-shell" data-theme={effectiveTheme} data-theme-mode={themeMode}>
      {/* Sidebar */}
      <aside className="admin-sidebar">
        <div className="admin-brand">
          <img src="/logo_main.png" alt="Logo Sambal Joelid" />
          <div><b>Sambal Joelid</b><small>Pusat Operasional</small></div>
        </div>
        <nav>
          <button className={kind === 'dashboard' ? 'active' : ''} onClick={() => switchKind('dashboard')}>
            <LayoutDashboard /> Dashboard
          </button>
          <button className={kind === 'orders' ? 'active' : ''} onClick={() => switchKind('orders')}>
            <ShoppingCart /> Pesanan <i>{kind === 'orders' ? data.length : ''}</i>
          </button>
          <button className={kind === 'complaints' ? 'active' : ''} onClick={() => switchKind('complaints')}>
            <Headphones /> Keluhan <i>{kind === 'complaints' ? data.length : ''}</i>
          </button>
          <button className={kind === 'whatsapp' ? 'active' : ''} onClick={() => switchKind('whatsapp')}>
            <MessageCircle /> WhatsApp <i>{kind === 'whatsapp' ? data.length : ''}</i>
          </button>
          <button className={kind === 'settings' ? 'active' : ''} onClick={() => switchKind('settings')}>
            <Settings /> Pengaturan
          </button>
          <button className={kind === 'evaluation' ? 'active' : ''} onClick={() => switchKind('evaluation')}>
            <BrainCircuit /> Evaluasi
          </button>
          <button className="mobile-logout" onClick={onLogout}>
            <LogOut /> Keluar
          </button>
        </nav>
        <div className="sidebar-theme" aria-label="Tema admin">
          <span>Tema tampilan</span>
          <div role="group" aria-label="Pilih tema">
            <button title="Terang" aria-label="Tema terang" aria-pressed={themeMode === 'light'} onClick={() => setThemeMode('light')}><Sun size={15}/></button>
            <button title="Sistem" aria-label="Ikuti tema sistem" aria-pressed={themeMode === 'system'} onClick={() => setThemeMode('system')}><Monitor size={15}/></button>
            <button title="Gelap" aria-label="Tema gelap" aria-pressed={themeMode === 'dark'} onClick={() => setThemeMode('dark')}><Moon size={15}/></button>
          </div>
        </div>
        <div className="sidebar-foot">
          <span className="online-dot" style={{ opacity: realtimeConnected ? 1 : 0.3 }} /> {realtimeConnected ? 'Realtime terhubung' : 'Realtime terputus'}
          <button onClick={onLogout}>Keluar →</button>
        </div>
      </aside>

      {/* Workspace */}
      <div className="admin-workspace">
        <header className="admin-topbar">
          <div className="admin-hero-copy">
            <span className="admin-hero-kicker">DAPUR KOMANDO / {title.toLocaleUpperCase('id-ID')}</span>
            <h1>{title}</h1>
            <p>{subtitle}</p>
          </div>
          <span className="admin-hero-divider" aria-hidden="true" />
          <div className="admin-hero-brand">
            <img src="/logo_main.png" alt="Sambal Joelid" />
            <b>SAMBAL JOELID</b>
          </div>
        </header>

        {kind === 'settings' || kind === 'evaluation' ? null : kind === 'dashboard' ? (
          <>
            <CorbelDashboard token={token} revision={dashboardRevision} request={request} onGo={switchKind} onLogout={onLogout} theme={effectiveTheme} />
            <div className={`integration-status ${health?.waha === 'ONLINE' && !health?.degraded ? 'healthy' : 'degraded'}`}>
              <Wifi />
              <div>
                <b>Integrasi WhatsApp: {health?.waha || 'Memeriksa...'}{health?.sessionStatus ? ` (${health.sessionStatus})` : ''} · LLM: {health?.llm || 'Memeriksa...'}</b>
                <span>
                  {health?.message || (health?.llm === 'OFFLINE'
                    ? 'Mode degradasi: LLM offline. Bot hanya memakai aturan dan pencocokan menu, lalu handoff bila perlu.'
                    : health?.waha === 'ONLINE'
                      ? `Sesi WhatsApp aktif. ${health.webhook === 'RECEIVING' ? 'Webhook menerima aktivitas terbaru.' : health.webhook === 'IDLE' ? 'Tidak ada aktivitas webhook dalam 5 menit terakhir.' : 'Belum ada aktivitas webhook terpantau.'}`
                      : 'Status sedang diperiksa.')}
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="metric-grid">
            <article><small>Data {title}</small><strong>{data.length}</strong><span>Total saat ini</span></article>
            <article><small>Perlu perhatian</small><strong>{newCount}</strong><span>Baru atau menunggu</span></article>
            <article><small>Sedang aktif</small><strong>{activeCount}</strong><span>Dalam penanganan</span></article>
          </div>
        )}

        {error && <p className="error" role="alert">{error} <button type="button" onClick={load}>Coba lagi</button></p>}
        {loading && kind !== 'settings' && kind !== 'evaluation' && <p role="status">Memuat data…</p>}

        {kind === 'settings' && <CatalogSettings token={token} onError={setError} />}
        {kind === 'evaluation' && <BotEvaluation token={token} onError={setError} />}

        {kind !== 'dashboard' && kind !== 'settings' && kind !== 'evaluation' && (
          <div className={`admin-panel ${(detail || chatConv) ? 'has-detail' : ''}`}>
            {/* Daftar */}
            <section className="data-panel">
              <div className="panel-heading">
                <div>
                  <p className="eyebrow">MEJA OPERASIONAL</p>
                  <h2>{title}</h2>
                </div>
                <span className="panel-count">{filteredData.length} dari {data.length} data</span>
              </div>

              {kind !== 'whatsapp' && (
                <div className="admin-filter-bar">
                  <div className="filter-group">
                    <label htmlFor="f-status">Status</label>
                    <select id="f-status" value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
                      <option value="ALL">Semua Status</option>
                      {statusOptions.map(s => <option key={s} value={s}>{statusLabel(s)}</option>)}
                    </select>
                  </div>
                  {kind === 'orders' && (
                    <div className="filter-group">
                      <label htmlFor="f-branch">Cabang</label>
                      <select id="f-branch" value={filterBranch} onChange={e => setFilterBranch(e.target.value)}>
                        <option value="ALL">Semua Cabang</option>
                        {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </div>
                  )}
                  <div className="filter-group">
                    <label htmlFor="f-date">Rentang Waktu</label>
                    <select id="f-date" value={filterDatePreset} onChange={e => setFilterDatePreset(e.target.value)}>
                      <option value="ALL">Semua Waktu</option>
                      <option value="TODAY">Hari Ini</option>
                      <option value="7DAYS">7 Hari Terakhir</option>
                      <option value="30DAYS">30 Hari Terakhir</option>
                      <option value="CUSTOM">Pilih Tanggal...</option>
                    </select>
                  </div>
                  {filterDatePreset === 'CUSTOM' && (
                    <div className="filter-group date-range-group">
                      <label>Periode</label>
                      <div className="date-inputs">
                        <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} aria-label="Dari tanggal" />
                        <span>-</span>
                        <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} aria-label="Sampai tanggal" />
                      </div>
                    </div>
                  )}
                  <div className="filter-group sort-group">
                    <label>Urutan</label>
                    <button type="button" className="sort-toggle-btn" onClick={() => setSortOrder(p => p === 'ASC' ? 'DESC' : 'ASC')}>
                      <ArrowUpDown size={13} />{sortOrder === 'ASC' ? 'Masuk Lebih Dulu' : 'Terbaru Dulu'}
                    </button>
                  </div>
                  {hasActiveFilters && (
                    <div className="filter-group reset-group">
                      <label>&nbsp;</label>
                      <button type="button" className="reset-filter-btn" onClick={resetFilters}>
                        <RotateCcw size={12} /> Reset
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="table-head">
                <span>{kind === 'whatsapp' ? 'Nomor / Identitas' : 'Referensi'}</span>
                <span>Pelanggan / {kind === 'whatsapp' ? 'Kontak' : 'Cabang'} / Waktu</span>
                <span>Status</span>
              </div>
              <div className="table">
                {filteredData.map(x => (
                  <button
                    className={`row ${detail?.id === x.id ? 'selected' : ''}`}
                    key={x.id}
                    onClick={() => { open(x.id); }}
                  >
                    <b>{x.reference_number || `+${x.phone}`}</b>
                    <span>
                      <b>{x.customer_name || 'Pelanggan WhatsApp'}</b>
                      <small>
                        {kind !== 'whatsapp' ? (x.branch_name || 'Tanpa cabang') : (x.phone || 'Kontak WhatsApp')}
                        {(kind === 'whatsapp' ? x.last_activity_at || x.last_message_at || x.created_at : x.created_at) && <span className="row-timestamp"> • {formatDateTime(kind === 'whatsapp' ? x.last_activity_at || x.last_message_at || x.created_at : x.created_at)}</span>}
                      </small>
                    </span>
                    <em className={`status-badge status-${(x.status || x.state).toLowerCase()}`}>
                      {statusLabel(x.status || x.state)}
                    </em>
                  </button>
                ))}
                {!loading && !error && !filteredData.length && (
                  <div className="empty-state">
                    <b>{data.length ? 'Tidak ada data yang cocok dengan filter' : 'Belum ada data'}</b>
                    <span>{data.length ? 'Coba ubah opsi filter atau tekan tombol Reset.' : 'Data baru akan muncul otomatis di sini.'}</span>
                  </div>
                )}
              </div>
            </section>

            {/* Detail / Chat Panel */}
            {chatConv ? (
              <WhatsAppChat
                token={token}
                conversationId={chatConv.id}
                onClose={() => setChatConv(null)}
              />
            ) : detail ? (
              <aside className="detail-panel">
                <div className="detail-heading">
                  <div>
                    <p className="eyebrow">DETAIL</p>
                    <h3>{detail.reference_number || `+${detail.phone}`}</h3>
                  </div>
                  <button onClick={() => setDetail(null)} aria-label="Tutup detail">×</button>
                </div>

                <div className="detail-body">
                  <div className="customer-card">
                    <small>Pelanggan</small>
                    <b>{detail.customer_name || 'Pelanggan WhatsApp'}</b>
                    <span>{detail.customer_phone || detail.phone}</span>
                    {detail.branch_name && (
                      <div className="detail-timestamp">
                        <small>Cabang</small>
                        <span>{detail.branch_name}</span>
                      </div>
                    )}
                    {detail.created_at && (
                      <div className="detail-timestamp">
                        <small>{kind === 'whatsapp' ? 'Waktu Pesan Terakhir' : 'Waktu Masuk'}</small>
                        <time>{formatDateTime(kind === 'whatsapp' ? detail.last_activity_at || detail.last_message_at || detail.created_at : detail.created_at)}</time>
                      </div>
                    )}
                  </div>

                  {detail.items?.length > 0 && (
                    <div className="order-items">
                      <small>Rincian pesanan</small>
                      {detail.items.map(i => (
                        <div key={i.id}>
                          <span>{i.menu_name_snapshot} × {i.quantity}</span>
                          <b>{currency(i.subtotal)}</b>
                        </div>
                      ))}
                      {detail.total_amount && (
                        <div style={{ borderBottom: 'none', fontWeight: 600 }}>
                          <span>Total</span>
                          <b>{currency(detail.total_amount)}</b>
                        </div>
                      )}
                      {detail.notes && (
                        <div className="detail-customer-note">
                          <small>Catatan Pelanggan</small>
                          <p>{detail.notes}</p>
                        </div>
                      )}
                    </div>
                  )}

                  {kind === 'orders' && detail.payment_method && detail.payment_status === 'WAITING_PAYMENT' && (
                    <PaymentVerificationPanel
                      order={detail}
                      onConfirm={confirmPayment}
                      onReject={rejectPayment}
                      isProcessing={saving}
                    />
                  )}

                  {kind === 'whatsapp' ? (
                    <>
                      <label>
                        Mode percakapan
                        <select disabled={saving} value={detail.state} onChange={change}>
                          <option value="AI_ACTIVE">AI aktif</option>
                          <option value="WAITING_ADMIN">Menunggu admin</option>
                          <option value="ADMIN_ACTIVE">Admin aktif</option>
                        </select>
                      </label>
                      <p className="field-help">Mode admin bersifat sementara. AI akan aktif kembali otomatis setelah jeda berakhir.</p>
                      <button className="primary-action" onClick={() => setChatConv(detail)}>
                        <MessageCircle size={16} />
                        Buka percakapan →
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="detail-status-panel">
                        <div className="detail-status-head">
                          <div>
                            <small>Status Saat Ini</small>
                            <em className={`status-badge status-${String(detail.status || '').toLowerCase()}`}>
                              {statusLabel(detail.status)}
                            </em>
                          </div>
                          {detail.trackingUrl && (
                            <div className="detail-track-actions">
                              <a
                                href={detail.trackingUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="detail-track-link"
                                title="Buka halaman pelacakan pelanggan"
                              >
                                <ExternalLink size={13} /> Lacak
                              </a>
                              <button
                                type="button"
                                className="detail-track-copy"
                                onClick={async () => {
                                  try {
                                    await navigator.clipboard.writeText(detail.trackingUrl);
                                    setCopiedTrackUrl(true);
                                    window.setTimeout(() => setCopiedTrackUrl(false), 2000);
                                  } catch {
                                    // Abaikan bila clipboard tidak tersedia
                                  }
                                }}
                              >
                                {copiedTrackUrl ? <><Check size={12} /> Tersalin</> : <><Copy size={12} /> Salin Link</>}
                              </button>
                            </div>
                          )}
                        </div>

                        {statusNotice && (
                          <div className={`detail-status-notice ${statusNotice.type}`} role="status">
                            {statusNotice.text}
                          </div>
                        )}

                        <label className="detail-note-label">
                          Catatan untuk pelanggan (tampil di lacak &amp; WA)
                          <textarea
                            rows={2}
                            maxLength={500}
                            disabled={saving}
                            placeholder="Contoh: Pesanan sedang dimasak, estimasi 15 menit"
                            value={statusNoteDraft}
                            onChange={e => setStatusNoteDraft(e.target.value)}
                          />
                        </label>
                        {statusNoteDraft.trim() !== (detail.status_note || '').trim() && (
                          <button
                            type="button"
                            className="detail-save-note-btn"
                            disabled={saving}
                            onClick={() => submitStatusTransition(detail.status, statusNoteDraft, false)}
                          >
                            Simpan catatan saja
                          </button>
                        )}

                        <label className="wa-notify-toggle">
                          <input
                            type="checkbox"
                            checked={notifyCustomer}
                            onChange={e => setNotifyCustomer(e.target.checked)}
                            disabled={saving}
                          />
                          <span>Kirim notifikasi WhatsApp otomatis ke pelanggan</span>
                        </label>

                        {(() => {
                          const transitions = detail.allowedTransitions
                            ?? (kind === 'orders' ? ORDER_TRANSITIONS[detail.status] : COMPLAINT_TRANSITIONS[detail.status])
                            ?? [];
                          const actionLabels = kind === 'orders' ? ORDER_ACTION_LABELS : COMPLAINT_ACTION_LABELS;
                          if (!transitions.length) {
                            return <p className="detail-terminal-hint">Status sudah final — tidak ada tahapan lanjutan.</p>;
                          }
                          return (
                            <div className="detail-transition-actions">
                              {transitions.map(nextStatus => {
                                const isDanger = nextStatus === 'CANCELLED' || nextStatus === 'CLOSED';
                                const isPrimary = !isDanger;
                                return (
                                  <button
                                    key={nextStatus}
                                    type="button"
                                    disabled={saving}
                                    className={`transition-btn ${isDanger ? 'danger' : isPrimary ? 'primary' : ''}`}
                                    onClick={() => {
                                      if (nextStatus === 'CANCELLED') {
                                        setCancelPrompt({ targetStatus: 'CANCELLED', reason: statusNoteDraft });
                                      } else {
                                        submitStatusTransition(nextStatus, statusNoteDraft, notifyCustomer);
                                      }
                                    }}
                                  >
                                    {saving ? 'Menyimpan…' : (actionLabels[nextStatus] || statusLabel(nextStatus))}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })()}

                        {cancelPrompt && (
                          <div className="cancel-confirm-box">
                            <b>Konfirmasi Pembatalan Pesanan</b>
                            <label>
                              Alasan pembatalan (opsional, tampil ke pelanggan)
                              <textarea
                                rows={2}
                                maxLength={500}
                                value={cancelPrompt.reason}
                                onChange={e => setCancelPrompt(prev => ({ ...prev, reason: e.target.value }))}
                                placeholder="Contoh: Stok menu habis / cabang sedang tutup"
                              />
                            </label>
                            <div className="cancel-confirm-actions">
                              <button
                                type="button"
                                className="transition-btn danger"
                                disabled={saving}
                                onClick={() => submitStatusTransition(cancelPrompt.targetStatus, cancelPrompt.reason, notifyCustomer)}
                              >
                                {saving ? 'Membatalkan…' : 'Ya, Batalkan Pesanan'}
                              </button>
                              <button
                                type="button"
                                className="cancel-back-btn"
                                disabled={saving}
                                onClick={() => setCancelPrompt(null)}
                              >
                                Batal
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {detail.source && <SourceBadge source={detail.source} />}
                      {detail.source === 'WHATSAPP' && (detail.whatsapp_conversation_id || detail.conversation_id) && (
                        <button
                          className="primary-action chat-link"
                          onClick={() => setChatConv({ id: detail.whatsapp_conversation_id || detail.conversation_id })}
                        >
                          <MessageCircle size={16} /> Buka percakapan
                        </button>
                      )}
                      {kind === 'complaints' && (
                        <label style={{ marginTop: 14 }}>
                          Catatan internal
                          <textarea
                            key={detail.id}
                            defaultValue={detail.admin_notes || ''}
                            onBlur={async e => {
                              try {
                                await request(`/admin/complaints/${detail.id}/notes`, {
                                  method: 'PATCH',
                                  headers: { Authorization: `Bearer ${token}` },
                                  body: JSON.stringify({ adminNotes: e.target.value || null }),
                                });
                              } catch (noteError) { setError(noteError.message); }
                            }}
                          />
                        </label>
                      )}
                      {kind === 'complaints' && detail.description && (
                        <div className="detail-description">
                          <small>Deskripsi Keluhan</small>
                          <p>{detail.description}</p>
                        </div>
                      )}
                      {detail.history?.length > 0 && (
                        <div className="detail-history">
                          <small>Riwayat Status</small>
                          <ul>
                            {detail.history.map((h, idx) => (
                              <li key={h.id || idx}>
                                <div>
                                  <b>{statusLabel(h.status)}</b>
                                  {h.actor && <span className="detail-history-actor">{h.actor}</span>}
                                  {h.note && <p>{h.note}</p>}
                                </div>
                                <time>{formatDateTime(h.created_at)}</time>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </aside>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
