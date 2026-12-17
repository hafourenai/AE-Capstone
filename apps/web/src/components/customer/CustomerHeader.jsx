import { Search, ShoppingCart, ClipboardList, MapPin } from 'lucide-react';
import { currency } from '../../utils/format.js';

export default function CustomerHeader({ mode, onHome, onTrack, cartCount = 0, cartTotal = 0, onOpenCart, selectedBranch, onJumpBranch, menuQuery = '', onMenuQueryChange }) {
  return (
    <header className="customer-header">
      <button className="customer-logo" onClick={onHome} aria-label="Ke beranda Sambal Joelid">
        <img src="/assets/brand/sambal-joelid-logo.png" alt="Logo Sambal Joelid" />
        <span><b>SAMBAL JOELID</b><small>PEDASNYA KELEWATAN, BIKIN NAGIH!</small></span>
      </button>
      {mode === 'order' && <div className="customer-header-center">
        <button type="button" className="branch-status-pill" onClick={onJumpBranch}><MapPin size={15} /> {selectedBranch ? `Cabang: ${selectedBranch.name}` : 'Pilih Cabang'} {selectedBranch && (selectedBranch.is_open ? '(Buka)' : '(Tutup)')}</button>
        <label className="customer-header-search"><Search size={17} /><input aria-label="Cari menu favorit" placeholder="Cari menu favorit..." value={menuQuery} onChange={e => onMenuQueryChange?.(e.target.value)} /></label>
      </div>}
      <div className="customer-header-actions">
        <button type="button" className={`customer-header-track ${mode === 'track' ? 'active' : ''}`} onClick={onTrack}><ClipboardList size={17} /> Lacak Pesanan</button>
        <button type="button" className="customer-header-cart" onClick={onOpenCart} aria-label="Buka keranjang pesanan">
          <ShoppingCart size={18} /><span>Keranjang{cartCount > 0 && <><span className="desktop-cart-total"> ({cartCount}) • {currency(cartTotal)}</span><span className="mobile-cart-total"> ({cartCount})</span></>}</span>
          {cartCount > 0 && <b key={cartCount} className="cart-count-badge">{cartCount}</b>}
        </button>
      </div>
    </header>
  );
}
