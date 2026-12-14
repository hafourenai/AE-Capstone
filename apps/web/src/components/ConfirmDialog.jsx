import { useEffect, useRef } from 'react';
import { ShieldCheck, Trash2, X, XCircle } from 'lucide-react';

export default function ConfirmDialog({confirm, onClose, busy}) {
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);
  const isOpen = Boolean(confirm);
  useEffect(() => {
    if (!isOpen) return;
    returnFocusRef.current = document.activeElement;
    dialogRef.current?.querySelector('.confirm-cancel')?.focus();
    return () => returnFocusRef.current?.focus();
  }, [isOpen]);
  useEffect(() => {
    if (!confirm) return;
    const onKeyDown = event => {
      if (event.key === 'Escape' && !busy) onClose();
      if (event.key !== 'Tab') return;
      const controls = dialogRef.current?.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]');
      if (!controls?.length) { event.preventDefault(); dialogRef.current?.focus(); return; }
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialogRef.current.contains(document.activeElement))) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !dialogRef.current.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirm, busy, onClose]);
  if (!confirm) return null;
  return (
    <div className="confirm-overlay" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <section ref={dialogRef} tabIndex={-1} className="confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description">
        <div className="confirm-heading">
          <div className={`confirm-mark ${confirm.tone === 'danger' ? 'danger' : ''}`}>
            {confirm.tone === 'danger' ? <Trash2 size={24} strokeWidth={1.6} /> : <XCircle size={24} />}
          </div>
          <button className="confirm-close" type="button" aria-label="Tutup konfirmasi" disabled={busy} onClick={onClose}><X size={19} /></button>
        </div>
        <div className="confirm-copy">
          <h2 id="confirm-title">{confirm.title}</h2>
          <p id="confirm-description">{confirm.message} Tindakan ini tidak dapat dibatalkan.</p>
          {confirm.items?.length > 0 && <ul className="confirm-items">{confirm.items.map(item => <li key={item}>{item}</li>)}</ul>}
          {confirm.note && <div className="confirm-note"><ShieldCheck size={18} strokeWidth={1.7} /><p>{confirm.note}</p></div>}
        </div>
        <footer>
          <button type="button" className="confirm-cancel" disabled={busy} onClick={onClose}>Batal</button>
          <button type="button" className={`confirm-submit ${confirm.tone === 'danger' ? 'danger' : ''}`} disabled={busy} onClick={confirm.onConfirm}>{busy ? 'Memproses…' : confirm.actionLabel || 'Lanjutkan'}</button>
        </footer>
      </section>
    </div>
  );
}
