export const ORDER_STEPS = [
  { key: 'NEW', label: 'Diterima', desc: 'Pesanan masuk & tercatat' },
  { key: 'CONFIRMED', label: 'Dikonfirmasi', desc: 'Cabang mengonfirmasi pesanan' },
  { key: 'PROCESSING', label: 'Diproses', desc: 'Sedang disiapkan di dapur' },
  { key: 'COMPLETED', label: 'Selesai', desc: 'Pesanan siap / telah selesai' },
];
export const COMPLAINT_STEPS = [
  { key: 'NEW', label: 'Diterima', desc: 'Keluhan telah masuk' },
  { key: 'IN_REVIEW', label: 'Ditinjau', desc: 'Tim sedang memeriksa laporan' },
  { key: 'IN_PROGRESS', label: 'Ditangani', desc: 'Sedang ditindaklanjuti' },
  { key: 'RESOLVED', label: 'Terselesaikan', desc: 'Masalah telah diselesaikan' },
  { key: 'CLOSED', label: 'Ditutup', desc: 'Laporan selesai & ditutup' },
];
export const ORDER_TRANSITIONS = {
  NEW: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
};
export const COMPLAINT_TRANSITIONS = {
  NEW: ['IN_REVIEW'],
  IN_REVIEW: ['IN_PROGRESS', 'CLOSED'],
  IN_PROGRESS: ['RESOLVED', 'CLOSED'],
  RESOLVED: ['CLOSED'],
  CLOSED: [],
};
export const ORDER_ACTION_LABELS = {
  CONFIRMED: 'Konfirmasi Pesanan',
  PROCESSING: 'Mulai Proses',
  COMPLETED: 'Selesaikan Pesanan',
  CANCELLED: 'Batalkan Pesanan',
};
export const COMPLAINT_ACTION_LABELS = {
  IN_REVIEW: 'Tinjau Keluhan',
  IN_PROGRESS: 'Tangani Keluhan',
  RESOLVED: 'Tandai Terselesaikan',
  CLOSED: 'Tutup Keluhan',
};
export const ADMIN_STATUS_LABELS = {
  NEW: 'Baru', CONFIRMED: 'Dikonfirmasi', PROCESSING: 'Diproses',
  COMPLETED: 'Selesai', CANCELLED: 'Dibatalkan', IN_REVIEW: 'Ditinjau',
  IN_PROGRESS: 'Ditangani', RESOLVED: 'Terselesaikan', CLOSED: 'Ditutup',
  AI_ACTIVE: 'AI aktif', WAITING_ADMIN: 'Menunggu admin', ADMIN_ACTIVE: 'Admin aktif',
};
export const COMPLAINT_CATEGORY_LABELS = {
  KUALITAS_MAKANAN: 'Kualitas makanan',
  PELAYANAN: 'Pelayanan',
  KEBERSIHAN: 'Kebersihan',
  PESANAN: 'Kesalahan pesanan',
  LAINNYA: 'Lainnya',
};
