import { useState } from 'react';
import { Check, Info } from 'lucide-react';
import { paymentConfig } from '../../config/paymentConfig.js';
import './PaymentMethodPicker.css';

/**
 * PAYMENT METHOD PICKER
 * 
 * Komponen untuk memilih metode pembayaran dengan 3 opsi:
 * - COD (Cash on Delivery)
 * - QRIS (Statis)
 * - Transfer Bank
 */
export default function PaymentMethodPicker({ value, onChange }) {
  const methods = [
    {
      id: 'COD',
      icon: '💵',
      title: 'COD (Bayar di Tempat)',
      description: 'Bayar tunai saat pesanan diterima',
      info: 'Pembayaran dilakukan langsung kepada kurir atau di outlet saat pengambilan pesanan.',
    },
    {
      id: 'TRANSFER',
      icon: '🏦',
      title: 'Transfer Bank',
      description: 'Transfer ke rekening bank kami',
      info: `Transfer ke rekening ${paymentConfig.BANK_TRANSFER_ACCOUNTS[0]?.bankName || 'Bank'} kami. Detail rekening akan ditampilkan setelah pesanan dibuat.`,
    },
    {
      id: 'QRIS',
      icon: '📱',
      title: 'QRIS',
      description: 'Scan QRIS dengan e-wallet',
      info: 'Scan QRIS statis dengan aplikasi e-wallet (GoPay, OVO, Dana, dll). Masukkan nominal secara manual.',
    },
  ];

  return (
    <div className="payment-method-picker">
      <div className="payment-picker-header">
        <h3>Pilih Metode Pembayaran</h3>
        <p>Semua metode pembayaran akan diverifikasi oleh Admin kami</p>
      </div>
      
      <div className="payment-methods-grid">
        {methods.map((method) => (
          <label
            key={method.id}
            className={`payment-method-card ${value === method.id ? 'selected' : ''}`}
          >
            <input
              type="radio"
              name="paymentMethod"
              value={method.id}
              checked={value === method.id}
              onChange={(e) => onChange(e.target.value)}
              className="payment-radio"
            />
            
            <div className="payment-method-content">
              <div className="payment-method-header">
                <span className="payment-icon">{method.icon}</span>
                <div className="payment-method-text">
                  <strong className="payment-title">{method.title}</strong>
                  <span className="payment-description">{method.description}</span>
                </div>
                <div className="payment-check">
                  {value === method.id && <Check size={20} />}
                </div>
              </div>
              
              {value === method.id && (
                <div className="payment-info-box">
                  <Info size={16} />
                  <p>{method.info}</p>
                </div>
              )}
            </div>
          </label>
        ))}
      </div>
    </div>
  );
}
