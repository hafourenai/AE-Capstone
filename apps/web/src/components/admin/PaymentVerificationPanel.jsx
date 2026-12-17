import { useState } from 'react';
import { Check, X, ExternalLink, AlertTriangle, QrCode, Building2 } from 'lucide-react';
import { currency } from '../../utils/format.js';
import './PaymentVerificationPanel.css';

/**
 * PAYMENT VERIFICATION PANEL
 * 
 * Panel untuk Admin verifikasi pembayaran QRIS/Transfer
 * Menampilkan detail pembayaran dan tombol aksi konfirmasi/tolak
 */
export default function PaymentVerificationPanel({ order, onConfirm, onReject, isProcessing }) {
  const [confirmWarning, setConfirmWarning] = useState(false);
  const [rejectWarning, setRejectWarning] = useState(false);

  if (!order) return null;

  const { 
    payment_method, 
    payment_status, 
    total_amount, 
    customer_phone,
    customer_name,
    reference_number,
  } = order;

  // Hanya tampilkan jika QRIS/Transfer dan belum dibayar
  if (payment_method === 'COD' || payment_status !== 'WAITING_PAYMENT') {
    return null;
  }

  const handleConfirm = () => {
    if (!confirmWarning) {
      setConfirmWarning(true);
      return;
    }
    onConfirm();
  };

  const handleReject = () => {
    if (!rejectWarning) {
      setRejectWarning(true);
      return;
    }
    onReject();
  };

  const whatsappUrl = `https://wa.me/${customer_phone.replace(/^0/, '62').replace(/\D/g, '')}`;

  return (
    <div className="payment-verification-panel">
      <div className="verification-header">
        <div className="verification-icon">
          <AlertTriangle size={24} />
        </div>
        <div className="verification-title">
          <h3>Verifikasi Pembayaran Diperlukan</h3>
          <p>Pesanan ini menunggu konfirmasi pembayaran dari Admin</p>
        </div>
      </div>

      <div className="verification-info">
        <div className="verification-row">
          <span className="verification-label">Metode Pembayaran:</span>
          <strong className="verification-value">
            {payment_method === 'QRIS' ? <><QrCode size={15} aria-hidden="true" /> QRIS</> : <><Building2 size={15} aria-hidden="true" /> Transfer Bank</>}
          </strong>
        </div>
        <div className="verification-row">
          <span className="verification-label">Total yang Harus Dibayar:</span>
          <strong className="verification-value verification-amount">{currency(total_amount)}</strong>
        </div>
        <div className="verification-row">
          <span className="verification-label">Nomor Referensi:</span>
          <strong className="verification-value">{reference_number}</strong>
        </div>
        <div className="verification-row">
          <span className="verification-label">Pelanggan:</span>
          <div className="verification-customer">
            <span>{customer_name}</span>
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="verification-wa-link">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
              </svg>
              Chat via WA
              <ExternalLink size={12} />
            </a>
          </div>
        </div>
      </div>

      <div className="verification-instructions">
        <h4>Instruksi Verifikasi:</h4>
        <ol>
          <li>Hubungi pelanggan via WhatsApp untuk meminta bukti pembayaran</li>
          <li>Periksa bukti transfer/screenshot pembayaran sesuai nominal <strong>{currency(total_amount)}</strong></li>
          <li>Pastikan nama pengirim dan nominal sesuai</li>
          <li>Klik <strong>"Konfirmasi Pembayaran Valid"</strong> jika bukti valid</li>
          <li>Klik <strong>"Tolak Pembayaran"</strong> jika bukti tidak valid atau tidak diterima</li>
        </ol>
      </div>

      {confirmWarning && (
        <div className="verification-warning warning-confirm">
          <AlertTriangle size={18} />
          <p>
            <strong>Konfirmasi Terakhir:</strong> Pastikan Anda sudah menerima dan memverifikasi bukti pembayaran yang valid dari pelanggan. 
            Pesanan akan langsung diproses setelah dikonfirmasi.
          </p>
        </div>
      )}

      {rejectWarning && (
        <div className="verification-warning warning-reject">
          <AlertTriangle size={18} />
          <p>
            <strong>Peringatan:</strong> Menolak pembayaran akan membatalkan pesanan ini. 
            Pastikan bukti pembayaran memang tidak valid atau tidak diterima.
          </p>
        </div>
      )}

      <div className="verification-actions">
        <button
          type="button"
          className="verification-btn btn-confirm"
          onClick={handleConfirm}
          disabled={isProcessing}
        >
          <Check size={20} />
          {confirmWarning ? 'Ya, Konfirmasi Pembayaran Valid' : 'Konfirmasi Pembayaran Valid'}
        </button>
        
        <button
          type="button"
          className="verification-btn btn-reject"
          onClick={handleReject}
          disabled={isProcessing}
        >
          <X size={20} />
          {rejectWarning ? 'Ya, Tolak Pembayaran' : 'Tolak Pembayaran'}
        </button>

        {(confirmWarning || rejectWarning) && (
          <button
            type="button"
            className="verification-btn btn-cancel"
            onClick={() => {
              setConfirmWarning(false);
              setRejectWarning(false);
            }}
            disabled={isProcessing}
          >
            Batalkan
          </button>
        )}
      </div>
    </div>
  );
}
