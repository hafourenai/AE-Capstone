import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Copy, Check, CheckCircle2, Package, QrCode, Building2, AlertTriangle, AtSign, Phone, Mail, Flame } from 'lucide-react';
import { paymentConfig, resolvePaymentConfig, generatePaymentProofWhatsAppLink, formatCopyableAmount } from '../../config/paymentConfig.js';
import { currency } from '../../utils/format.js';
import './InvoiceView.css';

/**
 * INVOICE DINAMIS SAMBAL JOELID
 * 
 * Komponen invoice lengkap sesuai desain referensi dengan:
 * - Stempel status dinamis (payment & order status)
 * - Border ganda dengan notch effect
 * - Layout 2 kolom metadata
 * - Tabel rincian pesanan
 * - Box pembayaran kondisional (QRIS/Transfer)
 * - Footer dengan QR code tracking
 * - Responsif mobile & print-ready
 */
export default function InvoiceView({ order, businessInfo = {}, onNavigateToTracking, onNavigateHome, paymentSettings = resolvePaymentConfig(null), autoPrint = false }) {
  const settings = resolvePaymentConfig(paymentSettings);
  const [copiedField, setCopiedField] = useState('');
  const [qrReady, setQrReady] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');

  const copyToClipboard = async (text, field) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(''), 2000);
    } catch (err) {
      console.error('Copy failed:', err);
    }
  };

  if (!order) {
    return <div className="invoice-error">Data pesanan tidak tersedia</div>;
  }

  const {
    referenceNumber,
    customerName,
    customerPhone,
    branchName,
    totalAmount,
    paymentMethod = 'COD',
    paymentStatus = 'COD_UNPAID',
    status,
    paidAt,
    updatedAt,
    createdAt,
    items = [],
  } = order;

  // Format tanggal
  const orderDate = new Date(createdAt);
  const dateFormatted = orderDate.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const timeFormatted = orderDate.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });

  // Determine stamp status
  const getStampConfig = () => {
    if (status === 'CANCELLED' || paymentStatus === 'REJECTED') return { text: 'DIBATALKAN', className: 'stamp-cancelled' };
    if (status === 'COMPLETED') return { text: 'PESANAN SELESAI • LUNAS', className: 'stamp-paid' };
    if (paymentStatus === 'PAID') return { text: 'PEMBAYARAN BERHASIL • LUNAS', className: 'stamp-paid' };
    if (paymentStatus === 'WAITING_PAYMENT') {
      return {
        text: 'MENUNGGU PEMBAYARAN',
        className: 'stamp-waiting',
      };
    }
    if (paymentStatus === 'COD_UNPAID') return { text: 'PESANAN BERHASIL • COD', className: 'stamp-cod' };
    return { text: 'PESANAN BERHASIL', className: 'stamp-success' };
  };

  const stampConfig = getStampConfig();

  // Banner message dinamis
  const getBannerMessage = () => {
    if (status === 'COMPLETED') return { title: 'Pesanan Anda telah selesai!', subtitle: 'Terima kasih telah memesan di Sambal Joelid. Dokumen ini adalah bukti pembayaran sah Anda.' };
    if (paymentStatus === 'PAID') return { title: 'Pembayaran berhasil diverifikasi!', subtitle: 'Pesanan Anda sedang diproses. Simpan atau cetak invoice ini sebagai bukti pembayaran resmi.' };
    if (paymentStatus === 'COD_UNPAID' && status !== 'NEW') {
      return {
        title: 'Terima kasih! Pesanan Anda sudah kami terima.',
        subtitle: 'Simpan nomor referensi ini untuk memudahkan pengecekan.',
      };
    }
    if (paymentStatus === 'WAITING_PAYMENT') {
      return {
        title: 'Pesanan dicatat! Selesaikan pembayaran Anda.',
        subtitle: 'Lakukan pembayaran sesuai nominal dan kirim bukti transfer ke WhatsApp kami agar pesanan segera diproses.',
      };
    }
    return {
      title: 'Terima kasih! Pesanan Anda sudah kami terima.',
      subtitle: 'Simpan nomor referensi ini untuk memudahkan pengecekan.',
    };
  };

  const bannerMsg = getBannerMessage();

  // Show payment box hanya jika QRIS/Transfer dan belum dibayar
  const showPaymentBox = status !== 'CANCELLED' && paymentStatus !== 'PAID' && status !== 'COMPLETED' && (paymentMethod === 'QRIS' || paymentMethod === 'TRANSFER') && paymentStatus === 'WAITING_PAYMENT';
  const handlePrintInvoice = () => {
    const prevTitle = document.title;
    document.title = `Invoice-${paymentStatus === 'PAID' || status === 'COMPLETED' ? 'LUNAS-' : ''}${referenceNumber}`;
    window.print();
    setTimeout(() => { document.title = prevTitle; }, 1000);
  };
  useEffect(() => { if (autoPrint && qrReady) handlePrintInvoice(); }, [autoPrint, qrReady]);

  const normalizedItems = (items || []).map((item, idx) => {
    const name = item.menu_name_snapshot || item.name || `Item ${idx + 1}`;
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.unit_price_snapshot ?? item.unitPrice ?? item.price ?? 0);
    const subtotal = Number.isFinite(Number(item.subtotal)) ? Number(item.subtotal) : unitPrice * quantity;
    return { ...item, name, quantity, unitPrice, subtotal };
  });
  const safeTotal = Number.isFinite(Number(totalAmount)) ? Number(totalAmount) : normalizedItems.reduce((s, i) => s + i.subtotal, 0);
  const storePhone = (businessInfo?.phone || order.contact?.phone || '').trim();
  const storeInstagram = (businessInfo?.instagram || order.contact?.instagram || '').trim().replace(/^@+/, '');
  const storeEmail = (businessInfo?.email || order.contact?.email || '').trim();
  const storeWebsite = (businessInfo?.website || order.contact?.website || '').trim();
  const trackingUrl = order.trackingUrl || (typeof window !== 'undefined' ? `${window.location.origin}/lacak/${encodeURIComponent(referenceNumber)}${order.trackingToken ? `?t=${encodeURIComponent(order.trackingToken)}` : ''}` : '');
  useEffect(() => {
    let active = true;
    if (typeof window === 'undefined' || !trackingUrl) { setQrReady(true); return () => { active = false; }; }
    QRCode.toDataURL(trackingUrl, { width: 160, margin: 1, errorCorrectionLevel: 'M', color: { dark: '#164227', light: '#FFFFFF' } })
      .then(url => { if (active) { setQrDataUrl(url); setQrReady(true); } })
      .catch(() => { if (active) setQrReady(true); });
    return () => { active = false; };
  }, [trackingUrl]);
  const whatsappLink = showPaymentBox ? generatePaymentProofWhatsAppLink({
    orderId: referenceNumber,
    customerName,
    branchName: branchName || 'Sambal Joelid',
    paymentMethod,
    totalAmount: safeTotal,
    itemsSummary: normalizedItems.slice(0, 2).map(i => `${i.name} x${i.quantity}`).join(', ') + (normalizedItems.length > 2 ? `, +${normalizedItems.length - 2} item` : ''),
    adminWhatsapp: settings.adminWhatsapp,
  }) : '';
  const copyableAmount = formatCopyableAmount(safeTotal);

  return (
    <div className="invoice-view">
      <div className="invoice-paper">
        {/* Border Double Frame */}
        <div className="invoice-frame">
          <div className="invoice-frame-inner">
            
            {/* Header Brand + Stamp */}
            <div className="invoice-header">
              <div className="invoice-brand">
                <img src={paymentConfig.STORE_LOGO_PATH} alt="Sambal Joelid Logo" className="invoice-logo" />
                <h1 className="invoice-brand-name">SAMBAL JOELID</h1>
                <p className="invoice-tagline">PEDESNYA KELEWATAN!</p>
                <p className="invoice-branch-info">{branchName || 'Sambal Joelid'}{storePhone ? ` • Telp: ${storePhone}` : ''}</p>
              </div>
              
              <div className={`invoice-stamp ${stampConfig.className}`}>
                {stampConfig.text}
              </div>
            </div>

            {/* Ribbon Header */}
            <div className="invoice-ribbon">
              <span className="invoice-ribbon-text">INVOICE / NOTA PEMESANAN RESMI</span>
            </div>

            {/* Metadata Box (2 Columns) */}
            <div className="invoice-metadata">
              <div className="invoice-meta-col">
                <div className="invoice-meta-row">
                  <span className="invoice-meta-label">NOMOR INVOICE:</span>
                  <span className="invoice-meta-value">
                    <strong>{referenceNumber}</strong>
                    <button
                      type="button"
                      className="invoice-copy-btn"
                      onClick={() => copyToClipboard(referenceNumber, 'invoice')}
                      aria-label="Salin nomor invoice"
                    >
                      {copiedField === 'invoice' ? <Check size={12} /> : <Copy size={12} />}
                      <span>{copiedField === 'invoice' ? 'Tersalin!' : 'Salin'}</span>
                    </button>
                  </span>
                </div>
                <div className="invoice-meta-row">
                  <span className="invoice-meta-label">PELANGGAN:</span>
                  <span className="invoice-meta-value">{customerName} • {customerPhone}</span>
                </div>
                <div className="invoice-meta-row">
                  <span className="invoice-meta-label">UNIT / CABANG:</span>
                  <span className="invoice-meta-value">{branchName || 'Cabang Pusat'}</span>
                </div>
              </div>

              <div className="invoice-meta-col">
                <div className="invoice-meta-row">
                  <span className="invoice-meta-label">TANGGAL / WAKTU:</span>
                  <span className="invoice-meta-value">{dateFormatted} | {timeFormatted} WIB</span>
                </div>
                <div className="invoice-meta-row">
                  <span className="invoice-meta-label">METODE PEMESANAN:</span>
                  <span className="invoice-meta-value">{order.source === 'WHATSAPP' ? 'WhatsApp Order' : 'Web Pemesanan'}</span>
                </div>
                <div className="invoice-meta-row">
                  <span className="invoice-meta-label">METODE PEMBAYARAN:</span>
                  <span className="invoice-meta-value">
                    {paymentMethod === 'COD' ? 'COD (Bayar di Tempat)' : paymentMethod === 'QRIS' ? 'QRIS' : 'Transfer Bank'}
                  </span>
                </div>
              </div>
            </div>

            {/* Banner Highlight */}
            <div className="invoice-banner">
              <strong>{bannerMsg.title}</strong>
              <p>{bannerMsg.subtitle}</p>
            </div>

            {(paymentStatus === 'PAID' || status === 'COMPLETED') && <div className="invoice-paid-badge-box"><CheckCircle2 size={20} /><strong>Pembayaran Lunas / Terverifikasi</strong><span>{paymentMethod === 'COD' ? 'COD' : paymentMethod === 'QRIS' ? 'QRIS' : 'Transfer Bank'}{(paidAt || updatedAt) ? ` · ${new Date(paidAt || updatedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB` : ''}</span></div>}

            {/* Table Rincian Pesanan */}
            <div className="invoice-table-wrapper">
              <table className="invoice-table">
                <thead>
                  <tr>
                    <th className="col-no">NO</th>
                    <th className="col-item">NAMA ITEM / DETAIL MENU</th>
                    <th className="col-qty">QTY</th>
                    <th className="col-price">HARGA</th>
                    <th className="col-total">TOTAL</th>
                  </tr>
                </thead>
                <tbody>
                  {normalizedItems.map((item, idx) => (
                    <tr key={item.id || idx}>
                      <td className="col-no">{String(idx + 1).padStart(2, '0')}</td>
                      <td className="col-item">
                        <strong>{item.name}</strong>
                        {item.note && <small className="item-note">Catatan: {item.note}</small>}
                      </td>
                      <td className="col-qty">{item.quantity} Porsi</td>
                      <td className="col-price">{currency(item.unitPrice)}</td>
                      <td className="col-total">{currency(item.subtotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="invoice-summary">
                <div className="invoice-summary-row">
                  <span>Subtotal:</span>
                  <span>{currency(safeTotal)}</span>
                </div>
                <div className="invoice-summary-row">
                  <span>Biaya Layanan & Ongkir:</span>
                  <span>Rp 0</span>
                </div>
                <div className="invoice-total-row">
                  <span><Flame size={18} aria-hidden="true" /> TOTAL:</span>
                  <strong>{currency(safeTotal)}</strong>
                </div>
              </div>
            </div>

            {/* Payment Instructions Box (Conditional) */}
            {showPaymentBox && (
              <div className="invoice-payment-box">
                <h3 className="payment-box-title">
                  {paymentMethod === 'QRIS' ? <><QrCode size={18} aria-hidden="true" /> Pembayaran via QRIS</> : <><Building2 size={18} aria-hidden="true" /> Pembayaran via Transfer Bank</> }
                </h3>

                {paymentMethod === 'QRIS' ? (
                  <div className="payment-qris">
                    <div className="qris-image-container">
                      <img src={settings.qrisImage} alt={`QRIS ${settings.qrisMerchant}`} className="qris-image" />
                      <a href={settings.qrisImage} download={`QRIS-Sambal-Joelid.${settings.qrisImage.startsWith('data:image/webp') ? 'webp' : settings.qrisImage.startsWith('data:image/jpeg') ? 'jpg' : 'png'}`} className="qris-download-btn">
                        Download QRIS
                      </a>
                    </div>
                    <div className="qris-warning">
                      <strong><AlertTriangle size={15} aria-hidden="true" /> PENTING:</strong> QRIS ini bersifat statis. Silakan masukkan nominal pembayaran secara manual sesuai total pesanan Anda:
                      <div className="qris-amount">
                        <strong>{currency(safeTotal)}</strong>
                        <button
                          type="button"
                          className="copy-amount-btn"
                          onClick={() => copyToClipboard(copyableAmount, 'amount')}
                        >
                          {copiedField === 'amount' ? <><Check size={14} /> Tersalin</> : <><Copy size={14} /> Salin Nominal</>}
                        </button>
                      </div>
                      <small>(Angka untuk paste: {copyableAmount})</small>
                    </div>
                  </div>
                ) : (
                  <div className="payment-transfer">
                    {settings.bankAccounts.map((bank, idx) => (
                      <div key={idx} className="bank-account">
                        <div className="bank-info">
                          <strong>{bank.bankName}</strong>
                          <div className="bank-account-number">
                            <span>{bank.accountNumber}</span>
                            <button
                              type="button"
                              className="copy-btn-small"
                              onClick={() => copyToClipboard(bank.accountNumber, `bank-${idx}`)}
                            >
                              {copiedField === `bank-${idx}` ? <Check size={12} /> : <Copy size={12} />}
                            </button>
                          </div>
                          <small>a.n. {bank.accountHolder}</small>
                        </div>
                      </div>
                    ))}
                    <div className="transfer-amount-box">
                      <span>Nominal Transfer Exact:</span>
                      <div className="transfer-amount">
                        <strong>{currency(safeTotal)}</strong>
                        <button
                          type="button"
                          className="copy-amount-btn"
                          onClick={() => copyToClipboard(copyableAmount, 'transfer-amount')}
                        >
                          {copiedField === 'transfer-amount' ? <><Check size={14} /> Tersalin</> : <><Copy size={14} /> Salin</>}
                        </button>
                      </div>
                      <small>(Angka untuk paste: {copyableAmount})</small>
                    </div>
                  </div>
                )}

                <a href={whatsappLink} target="_blank" rel="noopener noreferrer" className="wa-proof-btn">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                  </svg>
                  Kirim Bukti Pembayaran via WhatsApp
                </a>
              </div>
            )}

            {/* Notice WA Tracking */}
            <div className="invoice-wa-notice">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" className="wa-icon">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
              <p>Tautan pelacakan real-time juga dikirim ke nomor WhatsApp Anda.</p>
            </div>

            {/* Action Buttons */}
            <div className="invoice-actions no-print">
              <button type="button" className="invoice-btn invoice-btn-primary" onClick={onNavigateToTracking}>
                <Package size={18} />
                Pantau Status Sekarang →
              </button>
              <button type="button" className="invoice-btn invoice-btn-secondary" onClick={handlePrintInvoice}>
                Cetak / Simpan Invoice
              </button>
              <button type="button" className="invoice-btn invoice-btn-outline" onClick={onNavigateHome}>
                Kembali ke Awal
              </button>
            </div>

            {/* Footer with Notch */}
            <div className="invoice-footer">
              <div className="invoice-footer-left">
                <div className="invoice-qr-box">
                  <a href={trackingUrl} aria-label="Buka pelacakan pesanan"><img src={qrDataUrl} alt="QR Code Tracking" className="invoice-qr" /></a>
                  <span className="qr-label">SCAN STATUS PESANAN</span>
                </div>
                <div className="invoice-barcode">
                  <svg viewBox="0 0 200 40" className="barcode-svg">
                    <rect x="5" y="0" width="2" height="40" fill="#164227"/>
                    <rect x="10" y="0" width="4" height="40" fill="#164227"/>
                    <rect x="17" y="0" width="2" height="40" fill="#164227"/>
                    <rect x="22" y="0" width="6" height="40" fill="#164227"/>
                    <rect x="31" y="0" width="2" height="40" fill="#164227"/>
                    <rect x="36" y="0" width="4" height="40" fill="#164227"/>
                    <rect x="43" y="0" width="2" height="40" fill="#164227"/>
                    <rect x="48" y="0" width="6" height="40" fill="#164227"/>
                    <rect x="57" y="0" width="2" height="40" fill="#164227"/>
                    <rect x="62" y="0" width="4" height="40" fill="#164227"/>
                    <rect x="69" y="0" width="2" height="40" fill="#164227"/>
                    <rect x="74" y="0" width="6" height="40" fill="#164227"/>
                    <rect x="83" y="0" width="2" height="40" fill="#164227"/>
                    <rect x="88" y="0" width="4" height="40" fill="#164227"/>
                    <rect x="95" y="0" width="2" height="40" fill="#164227"/>
                  </svg>
                  <span className="barcode-text">{referenceNumber}</span>
                </div>
              </div>
              
              <div className="invoice-footer-right">
                <p className="footer-thank-you">{paymentConfig.FOOTER_THANK_YOU}</p>
                <p className="footer-tagline">{paymentConfig.FOOTER_TAGLINE}</p>
                <p className="footer-validity">{paymentConfig.FOOTER_VALIDITY} {branchName || 'Sambal Joelid'}.</p>
                {(storeInstagram || storePhone || storeEmail || storeWebsite) && <div className="footer-contacts">
                  {storeInstagram && <span><AtSign size={14} aria-hidden="true" /> @{storeInstagram}</span>}
                  {storePhone && <span><Phone size={14} aria-hidden="true" /> Telp: {storePhone}</span>}
                  {storeEmail && <span><Mail size={14} aria-hidden="true" /> {storeEmail}</span>}
                  {storeWebsite && <span>{storeWebsite}</span>}
                </div>}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
