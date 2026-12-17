import { MapPin, Check } from 'lucide-react';

export default function BranchPicker({ branches, value, onChange, loading, error, onRetry, forComplaint = false }) {
  const openCount = branches.filter(branch => Boolean(branch.is_open)).length;
  return (
    <section className="cj-branch-picker" id="cj-branches" tabIndex={-1} aria-labelledby="cj-branch-title">
      <div className="cj-section-heading"><div><p className="eyebrow">CABANG SAMBAL JOELID</p><h2 id="cj-branch-title">{forComplaint ? 'Cabang terkait' : 'Mau pesan dari mana?'}</h2></div>
        {!loading && !error && <span>{openCount} cabang buka</span>}
      </div>
      <p className="input-help">{forComplaint ? 'Opsional. Cabang yang tutup sementara tetap dapat menerima keluhan.' : 'Pilih cabang yang sesuai dengan lokasi Anda. Status mengikuti pengaturan restoran.'}</p>
      {loading && !branches.length && <p role="status">Memuat cabang…</p>}
      {error && <p className="error" role="alert">{error} <button type="button" onClick={onRetry}>Coba lagi</button></p>}
      {!loading && !error && !branches.length && <p role="status">Belum ada cabang tersedia. Silakan cek kembali nanti.</p>}
      {!loading && !error && branches.length > 0 && !openCount && !forComplaint && <p className="cj-branch-notice" role="status">Semua cabang sedang tutup. Anda masih bisa melihat menu, melacak pesanan, atau menyampaikan keluhan.</p>}
      <div className="cj-branch-options" role="group" aria-labelledby="cj-branch-title">
        {branches.map(branch => {
          const open = Boolean(branch.is_open);
          return <button key={branch.id} type="button" className={`cj-branch-option ${value === branch.id ? 'is-selected' : ''}`} aria-pressed={value === branch.id} disabled={!open && !forComplaint} onClick={() => onChange(value === branch.id && forComplaint ? '' : branch.id)}>
            <span className="cj-branch-option-head"><b>{branch.name}</b><span className={`cj-branch-status ${open ? 'is-open' : ''}`}>{open ? 'Buka' : 'Tutup sementara'}</span></span>
            {branch.address && <span className="cj-branch-address"><MapPin size={15} aria-hidden="true" />{branch.address}</span>}
            <span className="cj-branch-choice">{value === branch.id ? <><Check size={14} aria-hidden="true" /> Cabang dipilih</> : open || forComplaint ? 'Pilih cabang →' : 'Belum menerima pesanan'}</span>
          </button>;
        })}
      </div>
    </section>
  );
}
