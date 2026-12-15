import { Minus, Plus } from 'lucide-react';
import { currency } from '../../utils/format.js';

export default function MenuCard({ menu, quantity, onQuantityChange }) {
  return (
    <article className={`menu cj-menu-card ${quantity > 0 ? 'selected' : ''}`}>
      <div className="cj-menu-art" aria-hidden="true"><span>JOELID</span></div>
      <div className="menu-info">
        <b>{menu.name}</b>
        {menu.description && <small className="menu-desc">{menu.description}</small>}
        <small className="menu-price">{currency(menu.price)}</small>
      </div>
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
    </article>
  );
}
