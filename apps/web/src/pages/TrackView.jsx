import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, Headphones, MessageCircle, Package, Phone, RefreshCw, Search, ShieldCheck, XCircle, FileDown, Printer } from 'lucide-react';
import { request } from '../api/client.js';
import { currency, formatDateTime } from '../utils/format.js';
import { ORDER_STEPS, COMPLAINT_STEPS, COMPLAINT_CATEGORY_LABELS } from '../utils/status.js';
import { useTrackingRealtime } from '../hooks/useTrackingRealtime.js';

export default function TrackView({ initialReference = '', initialToken = '', onNavigateHome, onRouteSync, onOpenInvoice }) {
  const [refInput, setRefInput] = useState(initialReference);
  const [phoneLast4Input, setPhoneLast4Input] = useState('');
  const [activeAuth, setActiveAuth] = useState({
    reference: initialReference,
    token: initialToken,
    phoneLast4: '',
  });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(initialReference));
  const [error, setError] = useState('');
  const [needsPhoneVerify, setNeedsPhoneVerify] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [copied, setCopied] = useState(false);
  const lastRouteKeyRef = useRef(null);

  const fetchTracking = useCallback(async (reference, { token = '', phoneLast4 = '' } = {}, { pushHistory = false } = {}) => {
    const cleanRef = String(reference || '').trim().toUpperCase();
    if (!cleanRef) {
      setError('Masukkan nomor referensi pesanan (ORD-...) atau keluhan (CMP-...).');
      setData(null);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (token) qs.set('t', token);
      if (phoneLast4) qs.set('phoneLast4', phoneLast4);
      const queryStr = qs.toString();
      const result = await request(`/public/track/${encodeURIComponent(cleanRef)}${queryStr ? `?${queryStr}` : ''}`);
      setData(result);
      setNeedsPhoneVerify(false);
      setActiveAuth({ reference: result.referenceNumber, token, phoneLast4 });
      setRefInput(result.referenceNumber);
      if (pushHistory && onRouteSync) {
        lastRouteKeyRef.current = `${result.referenceNumber}|${token}`;
        onRouteSync(result.referenceNumber, token);
      }
    } catch (e) {
      if (e.code === 'VERIFICATION_REQUIRED') {
        setData(null);
        setNeedsPhoneVerify(true);
        setActiveAuth({ reference: cleanRef, token: '', phoneLast4: '' });
        if (pushHistory && onRouteSync) {
          lastRouteKeyRef.current = `${cleanRef}|`;
          onRouteSync(cleanRef, '');
        }
      } else if (e.code === 'INVALID_VERIFICATION') {
        setData(null);
        setNeedsPhoneVerify(true);
        setError(e.message);
      } else {
        setData(null);
        setNeedsPhoneVerify(false);
        setError(e.message);
      }
    } finally {
      setLoading(false);
    }
  }, [onRouteSync]);

  useEffect(() => {
    const routeKey = `${initialReference}|${initialToken}`;
    if (lastRouteKeyRef.current === routeKey) return;
    lastRouteKeyRef.current = routeKey;
    setRefInput(initialReference);
    if (initialReference) {
      fetchTracking(initialReference, { token: initialToken }, { pushHistory: false });
    } else {
      setData(null);
      setNeedsPhoneVerify(false);
      setActiveAuth({ reference: '', token: '', phoneLast4: '' });
      setPhoneLast4Input('');
      setError('');
      setLoading(false);
    }
  }, [initialReference, initialToken, fetchTracking]);

  useTrackingRealtime(data, activeAuth, setLiveConnected, setData);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const cleanRef = refInput.trim().toUpperCase();
    const cleanLast4 = phoneLast4Input.replace(/\D/g, '').slice(0, 4);
    const sameRefAsToken = cleanRef && activeAuth.token && cleanRef === activeAuth.reference;
    fetchTracking(
      cleanRef,
      { token: sameRefAsToken && !cleanLast4 ? activeAuth.token : '', phoneLast4: cleanLast4 },
      { pushHistory: true }
    );
  };

  const copyReference = async () => {
    if (!data?.referenceNumber) return;
    try {
      await navigator.clipboard.writeText(data.referenceNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Abaikan jika browser membatasi akses clipboard
    }
  };

  const steps = useMemo(() => {
    if (!data) return [];
    const historyMap = new Map();
    for (const item of data.history || []) {
      historyMap.set(item.status, item);
    }
    if (data.type === 'order') {
      if (data.status === 'CANCELLED') {
        const base = ORDER_STEPS.filter((s) => s.key === 'NEW' || historyMap.has(s.key));
        return [
          ...base.map((s) => ({
            ...s,
            done: true,
            current: false,
            timestamp: historyMap.get(s.key)?.createdAt || null,
            note: historyMap.get(s.key)?.note || null,
          })),
          {
            key: 'CANCELLED',
            label: 'Dibatalkan',
            desc: 'Pesanan dibatalkan',
            done: true,
            current: true,
            cancelled: true,
            timestamp: historyMap.get('CANCELLED')?.createdAt || data.updatedAt,
            note: historyMap.get('CANCELLED')?.note || data.statusNote || null,
          },
        ];
      }
      const currentIdx = ORDER_STEPS.findIndex((s) => s.key === data.status);
      return ORDER_STEPS.map((s, idx) => ({
        ...s,
        done: historyMap.has(s.key) || (currentIdx !== -1 && idx <= currentIdx),
        current: s.key === data.status,
        timestamp: historyMap.get(s.key)?.createdAt || null,
        note: historyMap.get(s.key)?.note || null,
      }));
    }

    if (data.status === 'CLOSED') {
      const reachedSteps = COMPLAINT_STEPS.filter((s) => s.key === 'NEW' || s.key === 'CLOSED' || historyMap.has(s.key));
      return reachedSteps.map((s) => ({
        ...s,
        done: true,
        current: s.key === 'CLOSED',
        timestamp: historyMap.get(s.key)?.createdAt || null,
        note: historyMap.get(s.key)?.note || null,
      }));
    }
    const currentIdx = COMPLAINT_STEPS.findIndex((s) => s.key === data.status);
    return COMPLAINT_STEPS.map((s, idx) => ({
      ...s,
      done: historyMap.has(s.key) || (currentIdx !== -1 && idx <= currentIdx),
      current: s.key === data.status,
      timestamp: historyMap.get(s.key)?.createdAt || null,
      note: historyMap.get(s.key)?.note || null,
    }));
  }, [data]);

  const waContactHref = useMemo(() => {
    const digits = String(data?.contact?.phone || '').replace(/\D/g, '');
    if (!digits) return '';
    const waDigits = digits.startsWith('0') ? `62${digits.slice(1)}` : digits.startsWith('62') ? digits : `62${digits}`;
    const msg = encodeURIComponent(`Halo Sambal Joelid, saya ingin menanyakan status ${data.referenceNumber}`);
    return `https://wa.me/${waDigits}?text=${msg}`;
  }, [data]);

  return (
    <section className="customer-form-page track-page">
      <button className="back" type="button" onClick={onNavigateHome}>← Kembali ke beranda</button>

      <div className="customer-form-banner track-banner">
        <div>
          <p className="eyebrow">LACAK REAL-TIME</p>
          <h1>Pantau status {data?.type === 'complaint' ? 'keluhan' : 'pesanan'}.</h1>
          <p>Masukkan kode referensi (ORD- atau CMP-) dan 4 digit terakhir nomor WhatsApp untuk melihat progres terbaru.</p>
        </div>
        <img src="/assets/brand/sambal-joelid-logo.png" alt="Logo Sambal Joelid" />
      </div>

      <div className="customer-form-card track-card">
        <form className="track-search-form" onSubmit={handleSearchSubmit}>
          <div className="track-search-grid">
            <div className="form-field">
              <label htmlFor="t-ref">Nomor Referensi</label>
              <input
                id="t-ref"
                value={refInput}
                onChange={(e) => setRefInput(e.target.value.toUpperCase())}
                placeholder="Contoh: ORD-20261201-ABCD1234"
                required
              />
            </div>
            <div className="form-field">
              <label htmlFor="t-last4">
                4 Digit Terakhir WhatsApp {activeAuth.token && refInput.trim().toUpperCase() === activeAuth.reference ? '(Opsional via tautan)' : '*'}
              </label>
              <input
                id="t-last4"
                inputMode="numeric"
                maxLength={4}
                pattern="[0-9]{4}"
                value={phoneLast4Input}
                onChange={(e) => setPhoneLast4Input(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder="Contoh: 7890"
                required={!(activeAuth.token && refInput.trim().toUpperCase() === activeAuth.reference)}
              />
            </div>
          </div>
          <div className="track-search-actions">
            <button className="customer-submit track-submit-btn" type="submit" disabled={loading}>
              <Search size={16} />
              <span>{loading ? 'Memeriksa…' : needsPhoneVerify ? 'Verifikasi & Lacak' : 'Cek Status'}</span>
            </button>
            {data && (
              <button
                type="button"
                className="track-refresh-btn"
                onClick={() => fetchTracking(data.referenceNumber, activeAuth)}
                disabled={loading}
              >
                <RefreshCw size={15} /> Muat Ulang
              </button>
            )}
          </div>
        </form>

        {needsPhoneVerify && !error && (
          <div className="track-verify-banner" role="status">
            <ShieldCheck size={18} />
            <div>
              <b>Verifikasi diperlukan untuk {activeAuth.reference}</b>
              <p>Masukkan 4 digit terakhir nomor WhatsApp yang digunakan saat mendaftar agar data Anda tetap aman.</p>
            </div>
          </div>
        )}

        {error && <p className="error" role="alert">{error}</p>}

        {loading && !data && (
          <div className="track-loading" role="status">
            <Clock size={18} />
            <span>Memuat informasi pelacakan…</span>
          </div>
        )}

        {data && (
          <div className="track-result">
            <div className="track-summary-card">
              <div className="track-summary-head">
                <div>
                  <span className="track-type-tag">
                    {data.type === 'order' ? <><Package size={13} /> PESANAN</> : <><Headphones size={13} /> KELUHAN</>}
                  </span>
                  <div className="track-ref-row">
                    <h2>{data.referenceNumber}</h2>
                    <button type="button" className="track-copy-btn" onClick={copyReference} title="Salin kode referensi">
                      {copied ? <><Check size={13} /> Tersalin</> : <><Copy size={13} /> Salin</>}
                    </button>
                  </div>
                </div>
                <div className="track-status-col">
                  <em className={`status-badge status-${data.status.toLowerCase()}`}>{data.statusLabel}</em>
                  <span className={`track-live-pill ${liveConnected ? 'online' : ''}`}>
                    <span className="track-live-dot" />
                    {liveConnected ? 'Pembaruan real-time aktif' : 'Sinkronisasi otomatis'}
                  </span>
                </div>
              </div>

              <div className="track-meta-grid">
                <div>
                  <small>Pelanggan</small>
                  <b>{data.customerNameMasked}</b>
                  {data.customerPhoneMasked && <span>{data.customerPhoneMasked}</span>}
                </div>
                {data.branch && (
                  <div>
                    <small>Cabang</small>
                    <b>{data.branch.name}</b>
                    {data.branch.address && <span>{data.branch.address}</span>}
                  </div>
                )}
                <div>
                  <small>Dibuat Pada</small>
                  <b>{formatDateTime(data.createdAt)}</b>
                  <span>Diperbarui {formatDateTime(data.updatedAt)}</span>
                </div>
              </div>

              {data.type === 'order' && <div className="track-invoice-actions">
                {(data.paymentStatus === 'PAID' || data.status === 'COMPLETED') ? <>
                  <button type="button" className="customer-submit" onClick={() => onOpenInvoice?.(data, activeAuth, { autoPrint: true })}><FileDown size={17} /> Download Invoice (Lunas)</button>
                  <button type="button" className="track-refresh-btn" onClick={() => onOpenInvoice?.(data, activeAuth, { autoPrint: false })}>Lihat Invoice</button>
                </> : data.paymentStatus === 'WAITING_PAYMENT' && data.status !== 'CANCELLED' ? <button type="button" className="customer-submit" onClick={() => onOpenInvoice?.(data, activeAuth, { autoPrint: false })}>Lanjutkan Pembayaran &amp; Invoice</button> : <button type="button" className="track-refresh-btn" onClick={() => onOpenInvoice?.(data, activeAuth, { autoPrint: false })}><Printer size={16} /> Lihat / Cetak Invoice</button>}
              </div>}

              {data.statusNote && (
                <div className={`track-note-callout ${data.status === 'CANCELLED' ? 'cancelled' : ''}`}>
                  {data.status === 'CANCELLED' ? <XCircle size={18} /> : <MessageCircle size={18} />}
                  <div>
                    <small>{data.status === 'CANCELLED' ? 'Alasan Pembatalan' : 'Catatan dari Tim Sambal Joelid'}</small>
                    <p>{data.statusNote}</p>
                  </div>
                </div>
              )}
            </div>

            <div className="track-stepper-card">
              <div className="track-section-head">
                <h3>Tahapan Progres</h3>
                <span>{data.statusLabel}</span>
              </div>
              <ol className="track-stepper">
                {steps.map((step, index) => (
                  <li
                    key={step.key}
                    className={`track-step ${step.done ? 'done' : 'upcoming'} ${step.current ? 'current' : ''} ${step.cancelled ? 'cancelled' : ''}`}
                  >
                    <div className="track-step-marker">
                      {step.cancelled ? <XCircle size={16} /> : step.done ? <CheckCircle2 size={16} /> : <span>{index + 1}</span>}
                    </div>
                    <div className="track-step-body">
                      <div className="track-step-title">
                        <b>{step.label}</b>
                        {step.timestamp && <time>{formatDateTime(step.timestamp)}</time>}
                      </div>
                      <small>{step.desc}</small>
                      {step.note && <p className="track-step-note">“{step.note}”</p>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="track-details-grid">
              <div className="track-detail-box">
                <div className="track-section-head">
                  <h3>{data.type === 'order' ? 'Rincian Pesanan' : 'Detail Keluhan'}</h3>
                  {data.type === 'order' && <strong>{currency(data.totalAmount)}</strong>}
                </div>
                {data.type === 'order' ? (
                  <>
                    <div className="track-items-list">
                      {(data.items || []).map((item, idx) => (
                        <div key={idx} className="track-item-row">
                          <span>{item.name} <b>× {item.quantity}</b></span>
                          <b>{currency(item.subtotal)}</b>
                        </div>
                      ))}
                    </div>
                    {data.notes && (
                      <div className="track-customer-notes">
                        <small>Catatan pelanggan</small>
                        <p>{data.notes}</p>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="track-complaint-body">
                    {data.category && (
                      <span className="category-badge">{COMPLAINT_CATEGORY_LABELS[data.category] || data.category}</span>
                    )}
                    <p>{data.description}</p>
                  </div>
                )}
              </div>

              <div className="track-detail-box">
                <div className="track-section-head">
                  <h3>Riwayat Aktivitas</h3>
                  <span>{(data.history || []).length} catatan</span>
                </div>
                <ul className="track-history-list">
                  {(data.history || []).map((entry, idx) => (
                    <li key={idx}>
                      <div>
                        <b>{entry.statusLabel}</b>
                        {entry.note && <p>{entry.note}</p>}
                      </div>
                      <time>{formatDateTime(entry.createdAt)}</time>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="track-contact-card">
              <div>
                <small>BUTUH BANTUAN?</small>
                <h3>{data.contact?.businessName || 'Sambal Joelid'}</h3>
                <p>
                  {data.branch?.address || data.contact?.address || 'Hubungi tim kami jika ada pertanyaan terkait referensi ini.'}
                  {data.contact?.openingHours ? ` · Buka ${data.contact.openingHours}` : ''}
                </p>
              </div>
              {waContactHref && (
                <a className="track-wa-btn" href={waContactHref} target="_blank" rel="noopener noreferrer">
                  <Phone size={15} /> Hubungi via WhatsApp
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
