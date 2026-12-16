import { useEffect, useRef } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { currency } from '../../utils/format.js';

export default function CartDrawer({ open, items, quantities, total, onQuantityChange, onClose, onCheckout }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    const onKeyDown = event => {
      if (event.key === 'Escape') closeRef.current();
      if (event.key === 'Tab') {
        const controls = [...dialogRef.current.querySelectorAll('button:not(:disabled), input, a[href]')];
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.body.style.overflow = 'hidden';
    dialogRef.current?.querySelector('button')?.focus();
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="cj-drawer-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="cj-cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cj-cart-title">
        <header><div><small>RINGKASAN PESANAN</small><h2 id="cj-cart-title">Keranjang Anda</h2></div><button type="button" onClick={onClose} aria-label="Tutup keranjang"><X /></button></header>
        <div className="cj-drawer-items">
          {items.map(item => (
            <article key={item.id}>
              <div><b>{item.name}</b><small>{currency(item.price)} / item</small></div>
              <div className="quantity-stepper">
                <button type="button" onClick={() => onQuantityChange(item.id, quantities[item.id] - 1)} aria-label={`Kurangi ${item.name}`}><Minus size={14} /></button>
                <span>{quantities[item.id]}</span>
                <button type="button" onClick={() => onQuantityChange(item.id, quantities[item.id] + 1)} aria-label={`Tambah ${item.name}`}><Plus size={14} /></button>
              </div>
            </article>
          ))}
          {!items.length && <p>Keranjang masih kosong. Yuk pilih menu favorit.</p>}
        </div>
        <footer><span>Total sementara</span><strong>{currency(total)}</strong><button type="button" disabled={!items.length} onClick={onCheckout}>Lanjut ke detail pesanan <span>→</span></button></footer>
      </section>
    </div>
  );
}
