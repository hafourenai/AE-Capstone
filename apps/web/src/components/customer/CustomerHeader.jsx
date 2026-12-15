import { Search } from 'lucide-react';

export default function CustomerHeader({ mode, branches, onHome, onTrack }) {
  return (
    <header className="customer-header">
      <button className="customer-logo" onClick={onHome} aria-label="Ke beranda Sambal Joelid">
        <span><img src="/assets/brand/sambal-joelid-logo.png" alt="Logo Sambal Joelid" /></span><b>SAMBAL<br />JOELID</b>
      </button>
      <span className="customer-header-note">PEDASNYA KELEWATAN, BIKIN NAGIH!</span>
      <div className="customer-header-actions">
        {branches.length > 0 && <span className="customer-header-tag">{branches.find(branch => branch.is_open !== 0)?.name || 'Pilih cabang'}</span>}
        <button type="button" className={`customer-header-track ${mode === 'track' ? 'active' : ''}`} onClick={onTrack}><Search size={15} /> Lacak Pesanan</button>
      </div>
    </header>
  );
}
