import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Headphones, Package, RefreshCw, Search, ShoppingCart } from 'lucide-react';
import { request } from '../api/client.js';
import { currency } from '../utils/format.js';
import { buildOrderNotes, ORDER_NOTES_LIMIT } from '../utils/customerOrderNotes.js';
import CustomerHeader from '../components/customer/CustomerHeader.jsx';
import MenuCard from '../components/customer/MenuCard.jsx';
import CartDrawer from '../components/customer/CartDrawer.jsx';
import DeliveryFields from '../components/customer/DeliveryFields.jsx';
import BranchPicker from '../components/customer/BranchPicker.jsx';
import PaymentMethodPicker from '../components/customer/PaymentMethodPicker.jsx';
import ConfirmationModal from '../components/customer/ConfirmationModal.jsx';
import InvoiceView from '../components/invoice/InvoiceView.jsx';
import TrackView from './TrackView.jsx';
import { resolvePaymentConfig } from '../config/paymentConfig.js';
import { useTrackingRealtime } from '../hooks/useTrackingRealtime.js';

export default function Customer({ mode, setMode, trackRoute, onOpenTrack, onSyncTrack }) {
  const [menus, setMenus] = useState([]);
  const [branches, setBranches] = useState([]);
  const [sent, setSent] = useState(null);
  const [error, setError] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [quantities, setQuantities] = useState({});
  const [menuQuery, setMenuQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState('');
  const [touched, setTouched] = useState({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [copiedReference, setCopiedReference] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartToast, setCartToast] = useState(null);
  const cartToastTimer = useRef(null);
  const [address, setAddress] = useState('');
  const [location, setLocation] = useState(null);
  const [itemNotes, setItemNotes] = useState({});
  const [orderNote, setOrderNote] = useState('');
  const [branchError, setBranchError] = useState('');
  const [branchLoading, setBranchLoading] = useState(true);
  const [recipient, setRecipient] = useState({ name: '', phone: '', confirmed: false });
  const [paymentMethod, setPaymentMethod] = useState('COD');
  const [paymentSettings, setPaymentSettings] = useState(() => resolvePaymentConfig(null));
  const [businessInfo, setBusinessInfo] = useState({});
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [pendingOrderData, setPendingOrderData] = useState(null);
  const [invoiceAutoPrint, setInvoiceAutoPrint] = useState(false);
  const [invoiceLiveConnected, setInvoiceLiveConnected] = useState(false);
  const updateInvoice = useCallback((next) => setSent(current => current?.kind === 'order' && current.referenceNumber === next.referenceNumber ? { ...current, ...next, items: (next.items || current.items || []).map(item => ({ ...item, menu_name_snapshot: item.menu_name_snapshot || item.name, unit_price_snapshot: item.unit_price_snapshot ?? item.unitPrice })) } : current), []);
  useTrackingRealtime(mode === 'invoice' ? sent : null, { token: sent?.trackingToken || '', phoneLast4: '' }, setInvoiceLiveConnected, updateInvoice);

  const refreshBranches = useCallback(async () => {
    try {
      const next = await request('/public/branches');
      setBranches(next);
      setBranchError('');
      return next;
    } catch (error) {
      setBranchError('Status cabang belum dapat diperbarui. Silakan coba lagi.');
      throw error;
    } finally { setBranchLoading(false); }
  }, []);

  const loadCatalog = useCallback(() => {
    setCatalogLoading(true);
    setCatalogError('');
    request('/public/menu')
      .then(setMenus)
      .catch(() => setCatalogError('Menu belum dapat dimuat. Silakan coba lagi.'))
      .finally(() => setCatalogLoading(false));
  }, []);

  useEffect(() => { loadCatalog(); }, [loadCatalog]);
  useEffect(() => { request('/public/payment-config').then(config => setPaymentSettings(resolvePaymentConfig(config))).catch(() => {}); request('/public/info').then(setBusinessInfo).catch(() => {}); }, []);
  useEffect(() => {
    const refresh = () => { if (document.visibilityState !== 'hidden') refreshBranches().catch(() => {}); };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const interval = window.setInterval(refresh, 30000);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(interval);
    };
  }, [refreshBranches]);

  const copySuccessReference = async () => {
    if (!sent?.referenceNumber) return;
    try {
      await navigator.clipboard.writeText(sent.referenceNumber);
      setCopiedReference(true);
      window.setTimeout(() => setCopiedReference(false), 2000);
    } catch { /* Clipboard may be unavailable in this browser context. */ }
  };

  const sendOrder = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitAttempted(true);
    if (!e.currentTarget.reportValidity()) return;
    
    const fd = new FormData(e.currentTarget);
    const items = menus
      .map(m => ({ menuId: m.id, quantity: Number(quantities[m.id] || 0) }))
      .filter(i => i.quantity > 0);
    
    if (!items.length) { 
      setError('Pilih minimal satu menu sebelum mengirim pesanan.'); 
      return; 
    }
    
    try {
      setError('');
      const latestBranches = await refreshBranches();
      const branch = latestBranches.find(item => item.id === selectedBranchId);
      if (!branch?.is_open) {
        setError('Cabang belum dipilih atau sudah tidak menerima pesanan. Pilih cabang yang buka; isi pesanan Anda tetap tersimpan.');
        document.getElementById('cj-branches')?.focus();
        return;
      }
      
      const notes = buildOrderNotes({ address, locationUrl: location?.url, menus, quantities, itemNotes, orderNote });
      
      // Simpan data pesanan dan buka modal konfirmasi
      const itemsWithDetails = items.map(item => {
        const menu = menus.find(m => m.id === item.menuId);
        return {
          menuId: item.menuId,
          name: menu?.name || 'Unknown',
          price: menu?.price || 0,
          quantity: item.quantity,
        };
      });
      
      setPendingOrderData({
        customerName: fd.get('name'),
        customerPhone: fd.get('phone'),
        branchId: selectedBranchId,
        branchName: branch.name,
        notes,
        items: itemsWithDetails,
        totalAmount: itemsWithDetails.reduce((sum, item) => sum + (item.price * item.quantity), 0),
        paymentMethod,
      });
      
      setShowConfirmModal(true);
    } catch (e) {
      setError(e.message);
      if (e.code === 'BRANCH_CLOSED' || e.code === 'BRANCH_NOT_FOUND') refreshBranches().catch(() => {});
    }
  };

  const confirmOrder = async () => {
    if (!pendingOrderData) return;
    
    try {
      setError('');
      setSubmitting(true);
      
      const created = await request('/public/orders', {
        method: 'POST',
        body: JSON.stringify({
          customerName: pendingOrderData.customerName,
          customerPhone: pendingOrderData.customerPhone,
          branchId: pendingOrderData.branchId,
          notes: pendingOrderData.notes,
          items: pendingOrderData.items.map(item => ({
            menuId: item.menuId,
            quantity: item.quantity,
          })),
          paymentMethod: pendingOrderData.paymentMethod,
        }),
      });
      
      setShowConfirmModal(false);
      setSent({ 
        ...created, 
        kind: 'order', 
        branchName: pendingOrderData.branchName,
        customerName: pendingOrderData.customerName,
        customerPhone: pendingOrderData.customerPhone,
        createdAt: new Date().toISOString(),
      });
      setQuantities({});
      setItemNotes({});
      setOrderNote('');
      setPaymentMethod('COD');
      setPendingOrderData(null);
      window.scrollTo({ top: 0 });
    } catch (e) {
      setError(e.message);
      setShowConfirmModal(false);
      if (e.code === 'BRANCH_CLOSED' || e.code === 'BRANCH_NOT_FOUND') refreshBranches().catch(() => {});
    } finally { 
      setSubmitting(false); 
    }
  };

  const sendComplaint = async (e) => {
    e.preventDefault();
    setSubmitAttempted(true);
    if (!e.currentTarget.reportValidity()) return;
    const fd = new FormData(e.currentTarget);
    try {
      setError('');
      setSubmitting(true);
      const created = await request('/public/complaints', {
        method: 'POST',
        body: JSON.stringify({
          customerName: fd.get('name'),
          customerPhone: fd.get('phone'),
          branchId: selectedBranchId || undefined,
          category: fd.get('category') || undefined,
          description: fd.get('description'),
        }),
      });
      setSent({ ...created, kind: 'complaint' });
    } catch (e) { setError(e.message); }
    finally { setSubmitting(false); }
  };

  const openTrackedInvoice = (payload, authInfo, { autoPrint = false } = {}) => {
    const order = { ...payload, referenceNumber: payload.referenceNumber, customerName: payload.customerName || payload.customerNameMasked, customerPhone: payload.customerPhone || payload.customerPhoneMasked, branchName: payload.branch?.name, trackingToken: authInfo.token || '', items: (payload.items || []).map(item => ({ ...item, menu_name_snapshot: item.menu_name_snapshot || item.name, unit_price_snapshot: item.unit_price_snapshot ?? item.unitPrice })) };
    sessionStorage.setItem(`verified-invoice:${order.referenceNumber}`, JSON.stringify({ order, phoneVerified: Boolean(authInfo.phoneLast4), phoneLast4: authInfo.phoneLast4 || '' }));
    setSent({ ...order, kind: 'order' });
    setInvoiceAutoPrint(autoPrint);
    setMode('invoice');
    const query = authInfo.token ? `?t=${encodeURIComponent(authInfo.token)}` : '';
    window.history.replaceState({}, '', `/invoice/${encodeURIComponent(order.referenceNumber)}${query}`);
  };

  const navigate = (next) => {
    setError('');
    if (next === 'track') {
      onOpenTrack('', '');
    } else {
      setMode(next);
    }
  };
  const setQuantity = (menuId, value) => {
    const next = Math.max(0, Math.min(99, Number(value) || 0));
    setQuantities(current => {
      const previous = current[menuId] || 0;
      if (next > previous) {
        const menu = menus.find(item => item.id === menuId);
        if (menu) {
          setCartToast({ id: `${menuId}-${Date.now()}`, name: menu.name });
          window.clearTimeout(cartToastTimer.current);
          cartToastTimer.current = window.setTimeout(() => setCartToast(null), 2200);
        }
      }
      return { ...current, [menuId]: next };
    });
  };
  useEffect(() => () => window.clearTimeout(cartToastTimer.current), []);
  const orderCount = Object.values(quantities).reduce((sum, qty) => sum + qty, 0);
  const orderTotal = menus.reduce((sum, menu) => sum + menu.price * (quantities[menu.id] || 0), 0);
  const selectedMenus = useMemo(() => menus.filter(m => (quantities[m.id] || 0) > 0), [menus, quantities]);
  const selectedBranch = useMemo(() => branches.find(b => b.id === selectedBranchId), [branches, selectedBranchId]);
  const fieldError = (name) => {
    const field = typeof document === 'undefined' ? null : document.getElementById(name);
    if (!field || field.validity.valid || !(submitAttempted || touched[name])) return '';
    if (field.validity.valueMissing) return 'Bagian ini wajib diisi.';
    if (field.validity.patternMismatch) return 'Masukkan nomor WhatsApp yang valid, contoh 081234567890.';
    if (field.validity.tooShort) return `Masukkan minimal ${field.minLength} karakter.`;
    return 'Periksa kembali isian ini.';
  };
  const markTouched = (name) => setTouched(current => ({ ...current, [name]: true }));
  const setItemNote = (menuId, value) => setItemNotes(current => ({ ...current, [menuId]: value }));
  const notesPreview = useMemo(() => {
    try {
      return { text: buildOrderNotes({ address, locationUrl: location?.url, menus, quantities, itemNotes, orderNote }), error: '' };
    } catch (error) {
      return { text: '', error: error.message };
    }
  }, [address, location, menus, quantities, itemNotes, orderNote]);

  const categoryList = useMemo(() => {
    const preferredOrder = [
      'Paket Ayam',
      'Paket Seafood & Ikan',
      'Paket Lainnya',
      'Lauk Ayam (Satuan)',
      'Lauk Seafood & Ikan (Satuan)',
      'Lauk & Sayur Satuan',
      'Minuman',
      'Kemasan & Tambahan',
      'Lainnya',
    ];
    const cats = Array.from(new Set(menus.map(m => m.category || 'Lainnya')));
    return cats.sort((a, b) => {
      const idxA = preferredOrder.indexOf(a);
      const idxB = preferredOrder.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [menus]);

  const groupedMenus = useMemo(() => {
    const groups = {};
    const q = menuQuery.trim().toLowerCase();
    const filtered = menus.filter(m => {
      const cat = m.category || 'Lainnya';
      if (activeCategory === '__SELECTED__' && !(quantities[m.id] > 0)) return false;
      if (activeCategory && activeCategory !== '__SELECTED__' && cat !== activeCategory) return false;
      if (q) {
        const matchName = m.name?.toLowerCase().includes(q);
        const matchDesc = m.description?.toLowerCase().includes(q);
        const matchCat = cat.toLowerCase().includes(q);
        if (!matchName && !matchDesc && !matchCat) return false;
      }
      return true;
    });

    categoryList.forEach(cat => {
      const items = filtered.filter(m => (m.category || 'Lainnya') === cat);
      if (items.length) groups[cat] = items;
    });
    return groups;
  }, [menus, menuQuery, activeCategory, quantities, categoryList]);

  return (
    <div className={`customer-page ${(mode === 'order' || mode === 'home') && orderCount > 0 && !sent ? 'has-sticky-cart' : ''}`}>
      <CustomerHeader
        mode={mode}
        onHome={() => { setSent(null); navigate('home'); }}
        onTrack={() => { setSent(null); navigate('track'); }}
        cartCount={orderCount}
        cartTotal={orderTotal}
        onOpenCart={() => setCartOpen(true)}
        selectedBranch={branches.find(branch => branch.id === selectedBranchId)}
        onJumpBranch={() => document.getElementById('cj-branches')?.scrollIntoView({ behavior: 'smooth' })}
        menuQuery={menuQuery}
        onMenuQueryChange={setMenuQuery}
      />

      {mode === 'invoice' && sent?.kind === 'order' ? <InvoiceView order={sent} businessInfo={businessInfo} paymentSettings={paymentSettings} autoPrint={invoiceAutoPrint} onNavigateToTracking={() => { setMode('track'); onOpenTrack(sent.referenceNumber, sent.trackingToken || ''); }} onNavigateHome={() => navigate('home')} /> : sent ? (
        sent.kind === 'order' ? (
          <InvoiceView 
            order={sent}
            paymentSettings={paymentSettings}
            autoPrint={invoiceAutoPrint}
            onNavigateToTracking={() => {
              const refCode = sent.referenceNumber;
              const tkn = sent.trackingToken || '';
              setSent(null);
              onOpenTrack(refCode, tkn);
            }}
            onNavigateHome={() => { setSent(null); navigate('home'); }}
          />
        ) : (
          <section className={`success customer-success ${mode === 'order' && orderCount > 0 ? 'has-sticky-cart' : ''}`}>
            <p className="eyebrow">BERHASIL DICATAT</p>
            <h2>Terima kasih! Keluhan Anda sudah kami terima.</h2>
            <p>Simpan nomor referensi ini untuk memudahkan pengecekan:</p>
            <div className="success-ref-copy">
              <strong>{sent.referenceNumber}</strong>
              <button type="button" onClick={copySuccessReference} aria-label="Salin nomor referensi">
                {copiedReference ? <><Check size={14} /> Tersalin</> : <><Copy size={14} /> Salin</>}
              </button>
            </div>
            <div className="customer-success-actions">
              <button
                type="button"
                className="success-track-btn"
                onClick={() => {
                  const refCode = sent.referenceNumber;
                  const tkn = sent.trackingToken || '';
                  setSent(null);
                  onOpenTrack(refCode, tkn);
                }}
              >
                Pantau Status Sekarang →
              </button>
              <button
                type="button"
                className="success-home-btn"
                onClick={() => { setSent(null); navigate('home'); }}
              >
                Kembali ke awal
              </button>
            </div>
          </section>
        )
      ) : mode === 'track' ? (
        <TrackView
          initialReference={trackRoute.reference}
          initialToken={trackRoute.token}
          onNavigateHome={() => navigate('home')}
          onRouteSync={onSyncTrack}
          onOpenInvoice={openTrackedInvoice}
        />
      ) : mode === 'home' ? (
        <section className="customer-form-page cj-storefront">
          <section className="customer-hero">
            <div className="customer-hero-copy">
              <p className="eyebrow">SELAMAT DATANG DI SAMBAL JOELID</p>
              <h1>Yang pedas,<br /><em>yang berkesan.</em></h1>
              <p>Mau pesan yang bikin nagih, pantau progres pesanan, atau sampaikan keluhan? Kami siap bantu.</p>
              <div className="customer-hero-actions">
                <button onClick={() => navigate('order')}>Pesan sekarang <span>→</span></button>
                <button onClick={() => navigate('complaint')}>Sampaikan keluhan <span>↗</span></button>
                <button className="hero-track-btn" onClick={() => navigate('track')}>Lacak status <span>↗</span></button>
              </div>
            </div>
            <div className="customer-hero-art" aria-label="Sambal Joelid, sambal pedas autentik">
              <img src="/assets/brand/sambal-joelid-logo.png" alt="" />
              <span>RACIKAN PEDAS, RASA YANG NGENA.</span>
            </div>
          </section>
          <section className="customer-intro">
            <span>01 / PILIH LAYANAN</span>
            <h2>Ada yang bisa kami bantu?</h2>
            <p>Pilih kebutuhan Anda, kami urus sisanya.</p>
          </section>
          <section className="customer-choices three-cols" aria-label="Layanan pelanggan">
            <button className="customer-choice" onClick={() => navigate('order')}>
              <span className="customer-choice-icon"><ShoppingCart size={27} /></span>
              <span><small>PILIH MENU FAVORIT</small><b>Pesan makanan</b><span>Pilih menu, isi detail penerima dan alamat, lalu kirim pesanan.</span></span>
              <span className="customer-choice-arrow">↗</span>
            </button>
            <button className="customer-choice" onClick={() => navigate('complaint')}>
              <span className="customer-choice-icon"><Headphones size={27} /></span>
              <span><small>KAMI MENDENGAR</small><b>Sampaikan keluhan</b><span>Ceritakan pengalaman Anda agar kami bisa lebih baik.</span></span>
              <span className="customer-choice-arrow">↗</span>
            </button>
            <button className="customer-choice choice-track" onClick={() => navigate('track')}>
              <span className="customer-choice-icon"><Package size={27} /></span>
              <span><small>PANTAU REAL-TIME</small><b>Lacak status</b><span>Lihat progres pesanan atau tindak lanjut keluhan Anda.</span></span>
              <span className="customer-choice-arrow">↗</span>
            </button>
          </section>
        </section>
      ) : (
        <section className="customer-form-page">
          <button className="back" onClick={() => navigate('home')}>← Kembali ke beranda</button>
          <div className="customer-form-banner">
            <div>
              <p className="eyebrow">{mode === 'order' ? 'PESANAN BARU' : 'SUARA PELANGGAN'}</p>
              <h1>{mode === 'order' ? 'Racik pesanan Anda.' : 'Kami siap mendengar.'}</h1>
              <p>{mode === 'order' ? 'Pilih cabang, temukan menu favorit, lalu lengkapi detail pesanan.' : 'Cerita Anda membantu kami memberikan pengalaman yang lebih baik.'}</p>
            </div>
            <img src="/assets/brand/sambal-joelid-logo.png" alt="Logo Sambal Joelid" />
          </div>
          <div className="customer-form-card">
            {catalogError && <p className="error" role="alert">{catalogError} <button type="button" onClick={loadCatalog}>Coba lagi</button></p>}
            <form onSubmit={mode === 'order' ? sendOrder : sendComplaint} onInvalid={() => setSubmitAttempted(true)}>
              <BranchPicker branches={branches} value={selectedBranchId} onChange={id => { setSelectedBranchId(id); setError(''); }} loading={branchLoading} error={branchError} onRetry={() => refreshBranches().catch(() => {})} forComplaint={mode === 'complaint'} />
              {mode === 'order' && selectedBranchId && !branchLoading && !branchError && !selectedBranch?.is_open && <p className="error" role="alert">Cabang pilihan Anda sudah tidak menerima pesanan. Pilih cabang lain yang buka. Keranjang dan detail penerima tetap tersimpan.</p>}

              {mode === 'order' ? (
                <>
                  <div className="customer-form-section">
                    <div className="customer-menu-header">
                      <div>
                        <h2>Pilih menu favorit</h2>
                        <p>Klik <b>+ Tambah</b>, atur jumlah, lalu isi catatan menu bila perlu. Catatan bersifat opsional.</p>
                      </div>
                      <div className="customer-menu-search">
                        <Search size={14} />
                        <input
                          type="text"
                          aria-label="Cari menu favorit"
                          placeholder="Cari menu favorit..."
                          value={menuQuery}
                          onChange={e => setMenuQuery(e.target.value)}
                        />
                        {menuQuery && (
                          <button type="button" onClick={() => setMenuQuery('')} aria-label="Reset pencarian">×</button>
                        )}
                      </div>
                    </div>

                    {categoryList.length > 1 && (
                      <div className="customer-category-pills" role="group" aria-label="Filter kategori menu">
                        <button
                          type="button"
                          className={`cat-pill ${activeCategory === '' ? 'active' : ''}`}
                          aria-pressed={activeCategory === ''}
                          onClick={() => setActiveCategory('')}
                        >
                          Semua ({menus.length})
                        </button>
                        {orderCount > 0 && (
                          <button
                            type="button"
                            className={`cat-pill selected-pill ${activeCategory === '__SELECTED__' ? 'active' : ''}`}
                            aria-pressed={activeCategory === '__SELECTED__'}
                            onClick={() => setActiveCategory(activeCategory === '__SELECTED__' ? '' : '__SELECTED__')}
                          >
                            Dipilih ({selectedMenus.length})
                          </button>
                        )}
                        {categoryList.map(cat => (
                          <button
                            key={cat}
                            type="button"
                            className={`cat-pill ${activeCategory === cat ? 'active' : ''}`}
                            aria-pressed={activeCategory === cat}
                            onClick={() => setActiveCategory(activeCategory === cat ? '' : cat)}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="menu-groups" key={activeCategory}>
                      {Object.entries(groupedMenus).map(([category, items]) => (
                        <div key={category} className="menu-group-block">
                          <div className="menu-group-head">
                            <h3 className="menu-group-title">{category}</h3>
                            <span className="menu-group-count">{items.length} menu</span>
                          </div>
                          <div className="menu-list">
                            {items.map((m, index) => {
                              const qty = quantities[m.id] || 0;
                              return <MenuCard key={m.id} menu={m} quantity={qty} onQuantityChange={setQuantity} note={itemNotes[m.id] || ''} onNoteChange={setItemNote} cardIndex={index} />;
                            })}
                          </div>
                        </div>
                      ))}
                      {menus.length > 0 && !Object.keys(groupedMenus).length && (
                        <p className="menu-empty-filter">
                          Tidak ada menu yang cocok dengan pencarian/filter.{' '}
                          <button type="button" className="link-reset-btn" onClick={() => { setMenuQuery(''); setActiveCategory(''); }}>
                            Tampilkan semua menu
                          </button>
                        </p>
                      )}
                      {!menus.length && <p>{catalogLoading ? 'Memuat menu…' : catalogError ? 'Gagal memuat menu.' : 'Menu belum tersedia. Silakan coba lagi nanti.'}</p>}
                    </div>
                  </div>
                  <div className="form-field">
                    <label htmlFor="f-notes">Catatan umum (opsional)</label>
                    <textarea id="f-notes" name="notes" maxLength="150" value={orderNote} onChange={event => setOrderNote(event.target.value)} placeholder="Contoh: Hubungi saat tiba di depan pagar" />
                    <small className="input-help">Catatan khusus makanan ada di masing-masing menu setelah ditambahkan.</small>
                  </div>
                </>
              ) : (
                <>
                  <div className="form-field">
                    <label htmlFor="f-category">Kategori keluhan</label>
                    <select id="f-category" name="category">
                      <option value="">Pilih kategori (opsional)</option>
                      <option value="KUALITAS_MAKANAN">Kualitas makanan</option>
                      <option value="PELAYANAN">Pelayanan</option>
                      <option value="PESANAN">Kesalahan pesanan</option>
                      <option value="LAINNYA">Lainnya</option>
                    </select>
                  </div>
                  <div className="form-field">
                    <label htmlFor="f-desc">Ceritakan keluhan Anda</label>
                    <textarea id="f-desc" name="description" required minLength="10" maxLength="2000" placeholder="Ceritakan pengalaman Anda secara detail..." aria-invalid={Boolean(fieldError('f-desc'))} onBlur={() => markTouched('f-desc')} />
                    {fieldError('f-desc') && <small className="field-error" role="alert">{fieldError('f-desc')}</small>}
                  </div>
                </>
              )}

              <section className="cj-checkout" id="cj-checkout" aria-labelledby="cj-checkout-title">
                <div className="cj-section-heading"><h2 id="cj-checkout-title">{mode === 'order' ? 'Detail penerima' : 'Identitas Anda'}</h2></div>
                <div className="customer-form-row">
                  <div className="form-field">
                    <label htmlFor="f-name">Nama Anda</label>
                    <input id="f-name" name="name" required minLength="2" maxLength="100" autoComplete="name" placeholder="Contoh: Budi" value={recipient.name} onChange={e => setRecipient({ ...recipient, name: e.target.value })} aria-invalid={Boolean(fieldError('f-name'))} onBlur={() => markTouched('f-name')} />
                    {fieldError('f-name') && <small className="field-error" role="alert">{fieldError('f-name')}</small>}
                  </div>
                  <div className="form-field">
                    <label htmlFor="f-phone">Nomor WhatsApp</label>
                    <input id="f-phone" name="phone" type="tel" autoComplete="tel" required placeholder="Contoh: 081234567890" inputMode="tel" pattern="(\+?62|0)[0-9]{8,13}" value={recipient.phone} onChange={e => setRecipient({ ...recipient, phone: e.target.value })} aria-describedby="cj-phone-help" aria-invalid={Boolean(fieldError('f-phone'))} onBlur={() => markTouched('f-phone')} />
                    <small className="input-help" id="cj-phone-help">Gunakan nomor WhatsApp asli yang aktif. Konfirmasi dan tautan pelacakan dikirim ke nomor ini.</small>
                    {fieldError('f-phone') && <small className="field-error" role="alert">{fieldError('f-phone')}</small>}
                  </div>
                </div>
                {mode === 'order' && <>
                  <label className="cj-phone-confirm"><input type="checkbox" name="phoneConfirmed" required checked={recipient.confirmed} onChange={e => setRecipient({ ...recipient, confirmed: e.target.checked })} /><span>Saya memastikan nomor WhatsApp di atas benar, milik saya, aktif, dan dapat dihubungi.</span></label>
                  <DeliveryFields address={address} onAddressChange={setAddress} location={location} onLocationChange={setLocation} />
                  <PaymentMethodPicker value={paymentMethod} onChange={setPaymentMethod} paymentSettings={paymentSettings} />
                </>}
              </section>
              {mode === 'order' && (
                <div className="order-summary-box">
                  {selectedMenus.length > 0 && (
                    <div className="selected-items-list">
                      {selectedMenus.map(m => (
                        <span key={m.id} className="selected-item-chip">
                          <b>{m.name}</b> × {quantities[m.id]} · {currency(m.price * quantities[m.id])}
                          {itemNotes[m.id]?.trim() && <small>Catatan: {itemNotes[m.id].trim()}</small>}
                          <button type="button" onClick={() => setQuantity(m.id, 0)} aria-label={`Hapus ${m.name} dari pesanan`}>×</button>
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="order-summary">
                    <span><b>{orderCount}</b> item dipilih</span>
                    <strong>{currency(orderTotal)}</strong>
                  </div>
                  <p className="cj-checkout-branch">Cabang: <b>{selectedBranch?.name || 'Belum dipilih'}</b> <button type="button" onClick={() => document.getElementById('cj-branches')?.focus()}>Ganti</button></p>
                  <small className="input-help">Alamat / lokasi dan catatan dikirim bersama pesanan. Batas gabungan {ORDER_NOTES_LIMIT} karakter{notesPreview.text ? ` · ${notesPreview.text.length} terpakai` : ''}.</small>
                  {notesPreview.error && (address.trim() || location || submitAttempted) && <p className="field-error" role="alert">{notesPreview.error}</p>}
                </div>
              )}
              {error && <p className="error" role="alert">{error}</p>}
              {mode === 'order' && (!selectedBranch?.is_open || branchError) && <p className="input-help">{branchError ? 'Perbarui status cabang sebelum mengirim pesanan.' : 'Pilih cabang yang buka untuk mengirim pesanan.'} <button className="link-reset-btn" type="button" onClick={() => document.getElementById('cj-branches')?.focus()}>Lihat cabang</button></p>}
              <button className="customer-submit" type="submit" disabled={submitting || (mode === 'order' && (!orderCount || !selectedBranch?.is_open || Boolean(branchError) || catalogLoading || Boolean(catalogError)))}>
                {submitting && <RefreshCw size={16} className="btn-spinner" aria-hidden="true" />}
                {submitting ? 'Mengirim...' : mode === 'order' ? 'Kirim pesanan' : 'Kirim keluhan'} <span>→</span>
              </button>
            </form>
          </div>
        </section>
      )}

      {(mode === 'order' || mode === 'home') && orderCount > 0 && !sent && (
        <div className="cart-sticky-bar">
          <span><b>{orderCount}</b> item · {currency(orderTotal)}</span>
          <button type="button" onClick={() => setCartOpen(true)}>Lihat keranjang →</button>
        </div>
      )}
      {cartToast && !cartOpen && <div key={cartToast.id} className="cj-cart-toast" role="status"><Check size={18} /><span>{cartToast.name} ditambahkan ke keranjang</span><button type="button" onClick={() => { window.clearTimeout(cartToastTimer.current); setCartToast(null); setCartOpen(true); }}>Lihat</button></div>}
      <CartDrawer open={cartOpen} items={selectedMenus} quantities={quantities} total={orderTotal} onQuantityChange={setQuantity} onClose={() => setCartOpen(false)} onCheckout={() => {
        setCartOpen(false);
        navigate('order');
        window.requestAnimationFrame(() => {
          const nameField = document.getElementById('f-name');
          nameField?.scrollIntoView({ block: 'center' });
          nameField?.focus({ preventScroll: true });
        });
      }} />
      
      <ConfirmationModal
        isOpen={showConfirmModal}
        onClose={() => setShowConfirmModal(false)}
        onConfirm={confirmOrder}
        orderData={pendingOrderData || {}}
        isSubmitting={submitting}
      />
      
      <footer className="customer-footer">
        <b>SAMBAL JOELID</b>
        <span>Pedasnya kelewatan. Bikin nagih.</span>
      </footer>
    </div>
  );
}
