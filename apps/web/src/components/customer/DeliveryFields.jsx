import { useState } from 'react';
import { MapPin } from 'lucide-react';

export default function DeliveryFields({ address, onAddressChange, location, onLocationChange }) {
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');

  const locate = () => {
    setLocationError('');
    if (!navigator.geolocation || !window.isSecureContext) {
      setLocationError('Lokasi tidak tersedia di browser ini. Isi alamat lengkap secara manual atau buka melalui HTTPS.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(position => {
      const { latitude, longitude, accuracy } = position.coords;
      onLocationChange({ url: `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`, accuracy: Math.round(accuracy) });
      setLocating(false);
    }, error => {
      setLocating(false);
      setLocationError(error.code === 1
        ? 'Izin lokasi ditolak. Izinkan lokasi di browser atau isi alamat lengkap secara manual.'
        : 'Lokasi belum berhasil ditemukan. Coba lagi atau isi alamat lengkap secara manual.');
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };

  return (
    <fieldset className="cj-delivery-fields">
      <legend>Alamat tujuan pesanan</legend>
      <p>Isi alamat lengkap atau gunakan lokasi terkini jika Anda sedang berada di rumah / lokasi tujuan.</p>
      <div className="form-field">
        <label htmlFor="f-address">Alamat lengkap {location ? '(opsional, untuk memperjelas titik lokasi)' : '*'}</label>
        <textarea id="f-address" name="address" autoComplete="street-address" required={!location} minLength={10} maxLength={300} value={address} onChange={event => onAddressChange(event.target.value)} placeholder="Jalan, nomor rumah, RT/RW, kelurahan, kecamatan, kota, dan patokan" aria-describedby="cj-address-help" />
        <small className="input-help" id="cj-address-help">Jika memakai titik lokasi, tambahkan nomor rumah atau patokan bila diperlukan. Pastikan tujuan sudah benar sebelum mengirim.</small>
      </div>
      <button type="button" className="cj-location-button" onClick={locate} disabled={locating}><MapPin size={17} />{locating ? 'Mencari lokasi…' : location ? 'Perbarui lokasi terkini' : 'Gunakan lokasi terkini'}</button>
      <small className="input-help">Lokasi hanya diambil setelah Anda menekan tombol dan memberi izin. Titik akan ikut dikirim saat pesanan dikirim.</small>
      {location && <div className="cj-location-result" role="status">
        <a href={location.url} target="_blank" rel="noopener noreferrer">Periksa titik lokasi di peta ↗</a>
        <small>Perkiraan akurasi ±{location.accuracy} meter. Pastikan titik sesuai lokasi tujuan.</small>
        <button type="button" onClick={() => onLocationChange(null)}>Hapus titik lokasi</button>
      </div>}
      {locationError && <p className="field-error" role="alert">{locationError}</p>}
    </fieldset>
  );
}
