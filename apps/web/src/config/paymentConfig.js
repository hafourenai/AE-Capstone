/**
 * KONFIGURASI PEMBAYARAN STATIS SAMBAL JOELID
 * 
 * File ini berisi data pembayaran statis yang dapat diubah tanpa
 * menyentuh komponen UI. Semua metode pembayaran manual dan diverifikasi
 * oleh Admin, tanpa payment gateway pihak ketiga.
 */

export const paymentConfig = {
  // Admin WhatsApp untuk pengiriman bukti pembayaran
  ADMIN_WHATSAPP_NUMBER: '6282139847562', // Format: 628xxx (tanpa +)
  
  // Path logo dan aset brand
  STORE_LOGO_PATH: '/assets/brand/sambal-joelid-logo.png',
  
  // Path QRIS statis (upload file QRIS ke folder public/assets/payment/)
  STATIC_QRIS_IMAGE_PATH: '/assets/payment/qris-sambal-joelid.png',
  
  // Daftar rekening bank statis untuk transfer
  BANK_TRANSFER_ACCOUNTS: [
    {
      bankName: 'BCA',
      accountNumber: '1234567890',
      accountHolder: 'PT SAMBAL JOELID INDONESIA',
    },
    {
      bankName: 'Mandiri',
      accountNumber: '1370012345678',
      accountHolder: 'PT SAMBAL JOELID INDONESIA',
    },
  ],
  
  // Informasi sosial media dan kontak
  STORE_SOCIALS: {
    instagram: '@sambaljoelid',
    email: 'halo@sambaljoelid.com',
    website: 'sambaljoelid.com',
  },
  
  // Teks footer invoice
  FOOTER_TAGLINE: 'Pedesnya Kelewatan, Nikmatnya Ketagihan!',
  FOOTER_THANK_YOU: 'TERIMA KASIH ATAS PESANAN ANDA!',
  FOOTER_VALIDITY: 'Dokumen ini merupakan bukti transaksi sah dari',
};

/**
 * Generate WhatsApp link untuk kirim bukti pembayaran
 */
export function resolvePaymentConfig(remoteConfig) {
  return {
    qrisImage: remoteConfig?.qrisImage || paymentConfig.STATIC_QRIS_IMAGE_PATH,
    qrisMerchant: remoteConfig?.qrisMerchant || 'Sambal Joelid',
    adminWhatsapp: remoteConfig?.adminWhatsapp || paymentConfig.ADMIN_WHATSAPP_NUMBER,
    paymentInstructions: remoteConfig?.paymentInstructions || '',
    bankAccounts: remoteConfig?.bankAccounts?.length ? remoteConfig.bankAccounts : paymentConfig.BANK_TRANSFER_ACCOUNTS,
  };
}

export function generatePaymentProofWhatsAppLink({
  orderId,
  customerName,
  branchName,
  paymentMethod,
  totalAmount,
  itemsSummary,
  adminWhatsapp = paymentConfig.ADMIN_WHATSAPP_NUMBER,
}) {
  const methodLabel = paymentMethod === 'QRIS' ? 'QRIS' : 'Transfer Bank';
  
  const message = `Halo Admin Sambal Joelid, saya ingin mengirimkan bukti pembayaran untuk pesanan berikut:

*No. Invoice:* ${orderId}
*Nama:* ${customerName}
*Cabang:* ${branchName}
*Metode:* ${methodLabel}
*Total Tagihan:* Rp ${totalAmount.toLocaleString('id-ID')}
*Rincian:* ${itemsSummary}

Berikut saya lampirkan bukti pembayarannya. Terima kasih!`;

  return `https://wa.me/${adminWhatsapp}?text=${encodeURIComponent(message)}`;
}

/**
 * Format nominal untuk di-copy (angka murni tanpa titik pemisah)
 */
export function formatCopyableAmount(amount) {
  return String(amount); // Tanpa pemisah ribuan agar mudah di-paste
}

/**
 * Generate items summary untuk pesan WA
 */
export function generateItemsSummary(items) {
  if (!items || items.length === 0) return '-';
  if (items.length === 1) {
    return `${items[0].name} x${items[0].quantity}`;
  }
  if (items.length === 2) {
    return `${items[0].name} x${items[0].quantity}, ${items[1].name} x${items[1].quantity}`;
  }
  return `${items[0].name} x${items[0].quantity}, ${items[1].name} x${items[1].quantity}, +${items.length - 2} item lainnya`;
}
