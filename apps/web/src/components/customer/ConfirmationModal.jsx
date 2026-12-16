import { X, AlertTriangle } from 'lucide-react';
import { currency } from '../../utils/format.js';
import './ConfirmationModal.css';

/**
 * CONFIRMATION MODAL
 * 
 * Modal validasi konfirmasi pesanan sebelum submit ke database.
 * Menampilkan ringkasan lengkap pesanan, data pelanggan, dan metode pembayaran.
 * Wajib dikonfirmasi sebelum pesanan dibuat.
 */
export default function ConfirmationModal({
  isOpen,
  onClose,
  onConfirm,
  orderData,
  isSubmitting,
}) {
  if (!isOpen) return null;

  const {
    customerName,
    customerPhone,
    branchName,
    items,
    totalAmount,
    paymentMethod,
  } = orderData;

  const paymentMethodLabel = {
    COD: 'COD (Bayar di Tempat)',
    QRIS: 'QRIS',
    TRANSFER: 'Transfer Bank',
  }[paymentMethod] || paymentMethod;

  return (
    <div className="confirmation-modal-overlay" onClick={onClose}>
      <div className="confirmation-modal" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="confirmation-close"
          onClick={onClose}
          aria-label="Tutup"
          disabled={isSubmitting}
        >
          <X size={24} />
        </button>

        <div className="confirmation-header">
          <div className="confirmation-icon">
            <AlertTriangle size={48} />
          </div>
          <h2>Konfirmasi Pesanan Anda</h2>
          <p>Pastikan seluruh data sudah benar sebelum melanjutkan</p>
        </div>

        <div className="confirmation-body">
          <div className="confirmation-section">
            <h3>Data Pelanggan</h3>
            <div className="confirmation-data">
              <div className="data-row">
                <span className="data-label">Nama:</span>
                <strong className="data-value">{customerName}</strong>
              </div>
              <div className="data-row">
                <span className="data-label">No. WhatsApp:</span>
                <strong className="data-value">{customerPhone}</strong>
              </div>
              <div className="data-row">
                <span className="data-label">Cabang:</span>
                <strong className="data-value">{branchName}</strong>
              </div>
            </div>
          </div>

          <div className="confirmation-section">
            <h3>Rincian Pesanan</h3>
            <div className="confirmation-items">
              {items.map((item, idx) => (
                <div key={idx} className="confirmation-item">
                  <div className="item-info">
                    <strong>{item.name}</strong>
                    <span className="item-qty">× {item.quantity}</span>
                  </div>
                  <span className="item-price">{currency(item.price * item.quantity)}</span>
                </div>
              ))}
            </div>
            <div className="confirmation-total">
              <span>Total Pembayaran:</span>
              <strong>{currency(totalAmount)}</strong>
            </div>
          </div>

          <div className="confirmation-section">
            <h3>Metode Pembayaran</h3>
            <div className="confirmation-payment">
              <strong>{paymentMethodLabel}</strong>
            </div>
          </div>

          <div className="confirmation-warning">
            <AlertTriangle size={20} />
            <p>
              <strong>Pastikan seluruh pesanan, jumlah, dan data Anda sudah benar.</strong>
              <br />
              Pesanan yang sudah dibuat tidak dapat diubah.
            </p>
          </div>
        </div>

        <div className="confirmation-actions">
          <button
            type="button"
            className="confirmation-btn btn-secondary"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Periksa Kembali
          </button>
          <button
            type="button"
            className="confirmation-btn btn-primary"
            onClick={onConfirm}
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Memproses...' : 'Ya, Pesanan Sudah Benar & Pesan Sekarang'}
          </button>
        </div>
      </div>
    </div>
  );
}
