import { Search } from 'lucide-react';

export default function CustomerHeader({ mode, selectedBranch, onChooseBranch, onHome, onTrack }) {
  return (
    <header className="customer-header">
      <button className="customer-logo" onClick={onHome} aria-label="Ke beranda Sambal Joelid">
        <span><img src="/assets/brand/sambal-joelid-logo.png" alt="Logo Sambal Joelid" /></span><b>SAMBAL<br />JOELID</b>
      </button>
      <span className="customer-header-note">PEDASNYA KELEWATAN, BIKIN NAGIH!</span>
      <div className="customer-header-actions">
        <button type="button" className="customer-header-tag" onClick={onChooseBranch} aria-label={selectedBranch ? `Ganti cabang, saat ini ${selectedBranch.name}${selectedBranch.is_open ? '' : ', tutup'}` : 'Pilih cabang'}>{selectedBranch?.name || 'Pilih cabang'}{selectedBranch && !selectedBranch.is_open ? ' · Tutup' : ''} <span aria-hidden="true">⌄</span></button>
        <button type="button" className={`customer-header-track ${mode === 'track' ? 'active' : ''}`} onClick={onTrack}><Search size={15} /> Lacak Pesanan</button>
      </div>
    </header>
  );
}
