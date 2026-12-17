import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { currency } from '../../utils/format.js';

export default function MenuCard({ menu, quantity, onQuantityChange, note = '', onNoteChange, showCategoryBadge = false, cardIndex = 0 }) {
  const [imgFailed, setImgFailed] = useState(false);
  const showPhoto = Boolean(menu.image_url && String(menu.image_url).trim() && !imgFailed);
  return (
    <article className={`menu cj-menu-card ${quantity > 0 ? 'selected' : ''}`} style={{ '--card-idx': Math.min(cardIndex, 8) }}>
      {showPhoto && <div className="cj-menu-photo"><img src={menu.image_url} alt={menu.name} loading="lazy" onError={() => setImgFailed(true)} /></div>}
      {!showPhoto && showCategoryBadge && <span className="cj-menu-category">{menu.category || 'Menu'}</span>}
      <div className="cj-menu-top">
        <div className="menu-info">
          <b>{menu.name}</b>
          {menu.description && <small className="menu-desc">{menu.description}</small>}
        </div>
      </div>
      <div className="cj-menu-bottom">
        <small className="menu-price">{currency(menu.price)}</small>
        <div className="menu-action">
        {quantity > 0 ? (
          <div className="quantity-stepper" aria-label={`Jumlah ${menu.name}`}>
            <button type="button" onClick={() => onQuantityChange(menu.id, quantity - 1)} aria-label={`Kurangi ${menu.name}`}><Minus size={15} /></button>
            <input name={`qty-${menu.id}`} type="number" min="0" max="99" value={quantity} onChange={event => onQuantityChange(menu.id, event.target.value)} aria-label={`Jumlah ${menu.name}`} />
            <button type="button" onClick={() => onQuantityChange(menu.id, quantity + 1)} aria-label={`Tambah ${menu.name}`}><Plus size={15} /></button>
          </div>
        ) : (
          <button type="button" className="menu-add-btn" onClick={() => onQuantityChange(menu.id, 1)} aria-label={`Tambah ${menu.name}`}><Plus size={15} /> Tambah</button>
        )}
        </div>
      </div>
      {quantity > 0 && <div className="form-field cj-item-note">
        <label htmlFor={`cj-note-${menu.id}`}>Catatan menu (opsional)</label>
        <textarea id={`cj-note-${menu.id}`} maxLength={100} rows={2} value={note} onChange={event => onNoteChange(menu.id, event.target.value)} placeholder="Contoh: Sambal dipisah, tanpa lalapan" />
        <small className="input-help">Berlaku untuk {quantity} porsi {menu.name}. Boleh dikosongkan.</small>
      </div>}
    </article>
  );
}
