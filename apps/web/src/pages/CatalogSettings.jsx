import { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, MapPin, MessageCircle, PlusCircle, Power, Search, Store, Trash2, Utensils, CreditCard } from 'lucide-react';
import { request } from '../api/client.js';
import { currency } from '../utils/format.js';
import ConfirmDialog from '../components/ConfirmDialog.jsx';
import PaymentSettingsTab from '../components/admin/PaymentSettingsTab.jsx';

export default function CatalogSettings({ token, onError }) {
  const [tab, setTab] = useState('menu');
  const [menus, setMenus] = useState([]);
  const [branches, setBranches] = useState([]);
  const [categories, setCategories] = useState([]);
  const [settings, setSettings] = useState({ opening_hours: '', address: '', phone: '', business_name: '', instagram: '', email: '', website: '' });
  const [templates, setTemplates] = useState({});
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  // Search & filter for menu
  const [menuSearch, setMenuSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [purgingInactive, setPurgingInactive] = useState(false);
  const [confirmation, setConfirmation] = useState(null);

  // Modal for Add/Edit Menu
  const [menuModal, setMenuModal] = useState(null);
  const [menuForm, setMenuForm] = useState({
    id: '',
    name: '',
    category: 'Lainnya',
    price: 15000,
    stock: 999,
    active: true,
    description: '',
    image_url: '',
    aliasesText: '',
  });

  // Modal for Add/Edit Branch
  const [branchModal, setBranchModal] = useState(null);
  const [branchForm, setBranchForm] = useState({ id: '', name: '', address: '', is_open: true });

  // Drafts for Bot Templates
  const [templateDrafts, setTemplateDrafts] = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [menuList, branchList, catList, settingMap, templateMap] = await Promise.all([
        request('/admin/menus', { headers }),
        request('/admin/branches', { headers }),
        request('/admin/menu-categories', { headers }),
        request('/admin/settings', { headers }),
        request('/admin/templates', { headers }),
      ]);
      setMenus(menuList);
      setBranches(branchList);
      setCategories(catList || []);
      setSettings(prev => ({ ...prev, ...settingMap }));
      setTemplates(templateMap);
      setTemplateDrafts(templateMap);
    } catch (error) {
      onError(error.message);
    } finally {
      setLoading(false);
    }
  }, [token, onError]);

  useEffect(() => { load(); }, [load]);

  const flash = (message) => { setNotice(message); setTimeout(() => setNotice(''), 3000); };

  // Menu operations
  const openAddMenu = () => {
    setMenuForm({
      id: '',
      name: '',
      category: categories[0] || 'Paket',
      price: 15000,
      stock: 999,
      active: true,
      description: '',
      aliasesText: '',
    });
    setMenuModal({ mode: 'create' });
  };

  const openEditMenu = (menu) => {
    setMenuForm({
      id: menu.id,
      name: menu.name,
      category: menu.category || 'Lainnya',
      price: menu.price,
      stock: menu.stock,
      active: Boolean(menu.active),
      description: menu.description || '',
      image_url: menu.image_url || '',
      aliasesText: Array.isArray(menu.aliases) ? menu.aliases.join(', ') : '',
    });
    setMenuModal({ mode: 'edit', id: menu.id });
  };

  const handleSaveMenu = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      const aliases = menuForm.aliasesText
        ? menuForm.aliasesText.split(/[,|\n]/).map(s => s.trim()).filter(Boolean)
        : [];
      const payload = {
        name: menuForm.name,
        category: menuForm.category,
        price: Number(menuForm.price),
        stock: Number(menuForm.stock),
        active: Boolean(menuForm.active),
        description: menuForm.description,
        image_url: menuForm.image_url,
        aliases,
      };

      if (menuModal.mode === 'create') {
        await request('/admin/menus', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(payload),
        });
        flash(`Menu "${menuForm.name}" berhasil ditambahkan.`);
      } else {
        await request(`/admin/menus/${menuModal.id}`, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(payload),
        });
        flash(`Menu "${menuForm.name}" berhasil diperbarui.`);
      }
      setMenuModal(null);
      await load();
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMenu = menu => setConfirmation({tone:'danger',title:`Hapus menu ${menu.name}?`,message:'Menu ini akan dihapus permanen dari katalog.',note:'Snapshot pada riwayat pesanan lama tetap tersimpan dan tidak akan berubah.',actionLabel:'Hapus menu',onConfirm:async()=>{setSaving(true);try{await request(`/admin/menus/${menu.id}`,{method:'DELETE',headers:{Authorization:`Bearer ${token}`}});flash(`Menu "${menu.name}" berhasil dihapus permanen.`);setConfirmation(null);await load();}catch(error){onError(error.message);}finally{setSaving(false);}}});

  const toggleMenuActive = async (menu) => {
    try {
      setSaving(true);
      await request(`/admin/menus/${menu.id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ active: !menu.active }),
      });
      flash(`Menu "${menu.name}" sekarang ${!menu.active ? 'Aktif' : 'Nonaktif'}.`);
      await load();
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const removeInactiveMenus = () => {
    const inactive = menus.filter(menu => !menu.active);
    if (!inactive.length) return;
    setConfirmation({tone:'danger',title:`Hapus ${inactive.length} menu nonaktif?`,message:'Menu berikut akan dihapus permanen dari katalog.',items:inactive.map(menu=>menu.name),note:'Snapshot pada riwayat pesanan akan tetap aman.',actionLabel:`Hapus ${inactive.length} menu`,onConfirm:async()=>{try{setPurgingInactive(true);for(const menu of inactive)await request(`/admin/menus/${menu.id}`,{method:'DELETE',headers:{Authorization:`Bearer ${token}`}});flash(`${inactive.length} menu nonaktif dihapus. Riwayat pesanan tetap tersimpan.`);setConfirmation(null);await load();}catch(error){onError(error.message);}finally{setPurgingInactive(false);}}});
  };

  // Branch operations
  const openAddBranch = () => {
    setBranchForm({ id: '', name: '', address: '', is_open: true });
    setBranchModal({ mode: 'create' });
  };

  const openEditBranch = (branch) => {
    setBranchForm({
      id: branch.id || '',
      name: branch.name || '',
      address: branch.address || '',
      is_open: branch.is_open === 1 || branch.is_open === true,
    });
    setBranchModal({ mode: 'edit', id: branch.id });
  };

  const handleSaveBranch = async (e) => {
    e.preventDefault();
    if (!branchForm.name.trim()) return;
    try {
      setSaving(true);
      const cleanedId = (branchForm.id || '').trim().toLowerCase();
      const payload = {
        ...(cleanedId ? { id: cleanedId } : {}),
        name: branchForm.name.trim(),
        address: (branchForm.address || '').trim(),
        is_open: Boolean(branchForm.is_open),
      };
      if (branchModal?.mode === 'edit') {
        await request(`/admin/branches/${branchModal.id}`, {
          method: 'PATCH',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(payload),
        });
        flash(`Cabang "${branchForm.name}" berhasil diperbarui.`);
      } else {
        await request('/admin/branches', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify(payload),
        });
        flash(`Cabang "${branchForm.name}" berhasil ditambahkan.`);
      }
      setBranchForm({ id: '', name: '', address: '', is_open: true });
      setBranchModal(null);
      await load();
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleBranchOpen = async (branch) => {
    try {
      setSaving(true);
      const nextIsOpen = branch.is_open === 1 ? false : true;
      await request(`/admin/branches/${branch.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ is_open: nextIsOpen }),
      });
      flash(`Cabang "${branch.name}" sekarang ${nextIsOpen ? 'BUKA' : 'TUTUP'}.`);
      await load();
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteBranch = branch => setConfirmation({tone:'danger',title:`Hapus cabang ${branch.name}?`,message:'Cabang ini akan dihapus jika belum memiliki riwayat transaksi.',note:'Jika sudah memiliki riwayat, cabang akan diarsipkan agar catatan transaksi tetap aman.',actionLabel:'Hapus cabang',onConfirm:async()=>{try{setSaving(true);const res=await request(`/admin/branches/${branch.id}`,{method:'DELETE',headers:{Authorization:`Bearer ${token}`}});flash(res?.archived?`Cabang "${branch.name}" dinonaktifkan karena memiliki riwayat data.`:`Cabang "${branch.name}" berhasil dihapus.`);setConfirmation(null);await load();}catch(error){onError(error.message);}finally{setSaving(false);}}});

  // Settings & Templates operations
  const saveSettings = async (event) => {
    event.preventDefault();
    try {
      setSaving(true);
      await request('/admin/settings', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify(settings),
      });
      flash('Informasi jam buka & usaha berhasil disimpan.');
    } catch (error) { onError(error.message); } finally { setSaving(false); }
  };

  const saveTemplate = async (key, contentToSave) => {
    const content = contentToSave !== undefined ? contentToSave : (templateDrafts[key] ?? templates[key] ?? '');
    try {
      setSaving(true);
      await request(`/admin/templates/${key}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ content }),
      });
      setTemplates(prev => ({ ...prev, [key]: content }));
      setTemplateDrafts(prev => ({ ...prev, [key]: content }));
      flash(`Perubahan template "${key}" berhasil disimpan.`);
    } catch (error) { onError(error.message); } finally { setSaving(false); }
  };

  const dirtyTemplateKeys = useMemo(() => {
    return Object.keys(templates).filter(key => (templateDrafts[key] ?? templates[key]) !== templates[key]);
  }, [templates, templateDrafts]);

  const saveAllTemplates = async () => {
    const keysToSave = dirtyTemplateKeys.length ? dirtyTemplateKeys : Object.keys(templates);
    if (!keysToSave.length) return;
    try {
      setSaving(true);
      await Promise.all(
        keysToSave.map(key =>
          request(`/admin/templates/${key}`, {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ content: templateDrafts[key] ?? templates[key] }),
          })
        )
      );
      setTemplates(prev => ({ ...prev, ...templateDrafts }));
      flash(`Berhasil menyimpan perubahan pada ${keysToSave.length} template bot.`);
    } catch (error) {
      onError(error.message);
    } finally {
      setSaving(false);
    }
  };

  // Filtered menus
  const filteredMenus = useMemo(() => {
    return menus.filter(m => {
      if (menuSearch) {
        const q = menuSearch.toLowerCase();
        const matchName = m.name?.toLowerCase().includes(q);
        const matchId = m.id?.toLowerCase().includes(q);
        const matchCat = m.category?.toLowerCase().includes(q);
        const matchAliases = Array.isArray(m.aliases) && m.aliases.some(a => a.toLowerCase().includes(q));
        if (!matchName && !matchId && !matchCat && !matchAliases) return false;
      }
      if (selectedCategory && (m.category || 'Lainnya') !== selectedCategory) return false;
      if (statusFilter === 'active' && !m.active) return false;
      if (statusFilter === 'inactive' && m.active) return false;
      return true;
    });
  }, [menus, menuSearch, selectedCategory, statusFilter]);

  return (
    <div className="settings-stack">
      {notice && <p className="settings-notice" role="alert">{notice}</p>}
      {loading && <p role="status">Memuat pengaturan…</p>}

      {/* Subtab Navigation */}
      <nav className="settings-nav-bar" aria-label="Navigasi Pengaturan">
        <button
          type="button"
          className={`subtab-btn ${tab === 'menu' ? 'active' : ''}`}
          onClick={() => setTab('menu')}
        >
          <Utensils size={15} /> Katalog Menu <span className="subtab-badge">{menus.length}</span>
        </button>
        <button
          type="button"
          className={`subtab-btn ${tab === 'branches' ? 'active' : ''}`}
          onClick={() => setTab('branches')}
        >
          <Store size={15} /> Cabang Restoran <span className="subtab-badge">{branches.length}</span>
        </button>
        <button
          type="button"
          className={`subtab-btn ${tab === 'info' ? 'active' : ''}`}
          onClick={() => setTab('info')}
        >
          <MapPin size={15} /> Info Usaha
        </button>
        <button type="button" className={`subtab-btn ${tab === 'payment' ? 'active' : ''}`} onClick={() => setTab('payment')}><CreditCard size={15} /> Pembayaran &amp; Handover</button>
        <button
          type="button"
          className={`subtab-btn ${tab === 'templates' ? 'active' : ''}`}
          onClick={() => setTab('templates')}
        >
          <MessageCircle size={15} /> Template Bot <span className="subtab-badge">{Object.keys(templates).length}</span>
        </button>
      </nav>

      {tab === 'payment' && <PaymentSettingsTab token={token} onNotice={flash} onError={onError} />}

      {/* Tab 1: Menu Makanan */}
      {tab === 'menu' && (
        <section className="data-panel settings-panel">
          <div className="panel-heading settings-heading">
            <div>
              <p className="eyebrow">KATALOG</p>
              <h2>Katalog Menu Restoran</h2>
              <p className="catalog-summary">{menus.length} menu · {menus.filter(menu => menu.active).length} aktif</p>
            </div>
            <div className="catalog-heading-actions">{menus.some(menu=>!menu.active) && <button type="button" className="action-btn-danger" onClick={removeInactiveMenus} disabled={purgingInactive}>{purgingInactive ? 'Menghapus…' : `Hapus ${menus.filter(menu=>!menu.active).length} menu nonaktif`}</button>}<button type="button" className="action-btn-primary" onClick={openAddMenu}><PlusCircle size={15} /> Tambah Menu Baru</button></div>
          </div>

          <div className="menu-toolbar">
            <div className="search-box">
              <Search size={14} />
              <input
                type="text"
                placeholder="Cari nama menu, id, atau alias..."
                value={menuSearch}
                onChange={e => setMenuSearch(e.target.value)}
              />
              {menuSearch && <button type="button" onClick={() => setMenuSearch('')} aria-label="Hapus pencarian">×</button>}
            </div>
            <select value={selectedCategory} onChange={e => setSelectedCategory(e.target.value)}>
              <option value="">Semua Kategori ({categories.length})</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="">Semua Status</option>
              <option value="active">Aktif</option>
              <option value="inactive">Nonaktif</option>
            </select>
          </div>

          <div className="admin-table-container">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Menu &amp; Deskripsi</th>
                  <th>Kategori</th>
                  <th>Harga</th>
                  <th>Stok</th>
                  <th>Status</th>
                  <th style={{ textAlign: 'right' }}>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const grouped = {};
                  filteredMenus.forEach(m => {
                    const cat = m.category || 'Lainnya';
                    if (!grouped[cat]) grouped[cat] = [];
                    grouped[cat].push(m);
                  });
                  const rows = [];
                  Object.entries(grouped).forEach(([cat, items]) => {
                    rows.push(
                      <tr key={`cat-${cat}`} className="category-group-row">
                        <td colSpan="6">{cat} <span className="category-group-count">({items.length})</span></td>
                      </tr>
                    );
                    items.forEach(menu => {
                      rows.push(
                        <tr key={menu.id} className={menu.active ? '' : 'row-muted'}>
                          <td>
                            <div className="menu-title-cell">
                              <b>{menu.name}</b>
                              <span className="menu-id-tag">{menu.id}</span>
                            </div>
                            {menu.description && <p className="menu-desc-text">{menu.description}</p>}
                            {menu.aliases?.length > 0 && (
                              <div className="menu-aliases-list">
                                <small>Alias: </small>
                                {menu.aliases.map((a, i) => (
                                  <span key={i} className="alias-chip">{a}</span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td><span className="category-badge">{menu.category || 'Lainnya'}</span></td>
                          <td className="price-cell" data-label="Harga">{currency(menu.price)}</td>
                          <td>
                            <span className={`stock-badge ${menu.stock < 10 ? 'low' : ''}`}>
                              {menu.stock === 0 ? 'Habis' : menu.stock < 10 ? `${menu.stock} · Menipis` : menu.stock}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className={`status-toggle ${menu.active ? 'active' : 'inactive'}`}
                              onClick={() => toggleMenuActive(menu)}
                              title="Klik untuk ubah status aktif/nonaktif"
                            >
                              {menu.active ? 'Aktif' : 'Nonaktif'}
                            </button>
                          </td>
                          <td style={{ textAlign: 'right' }}>
                            <div className="row-actions">
                              <button type="button" className="btn-icon" onClick={() => openEditMenu(menu)} title="Edit Menu">
                                <Edit2 size={14} />
                              </button>
                              <button type="button" className="btn-icon danger" onClick={() => handleDeleteMenu(menu)} title="Hapus Permanen">
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    });
                  });
                  return rows;
                })()}
                {!filteredMenus.length && (
                  <tr>
                    <td colSpan="6" className="table-empty">
                      {menus.length ? 'Tidak ada menu yang sesuai dengan filter pencarian.' : 'Belum ada menu tersimpan di database.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Modal Add / Edit Menu */}
          {menuModal && (
            <div className="modal-overlay" onClick={() => setMenuModal(null)}>
              <div className="modal-dialog" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                  <h3>{menuModal.mode === 'create' ? 'Tambah Menu Baru' : 'Edit Menu Makanan'}</h3>
                  <button type="button" className="close-btn" onClick={() => setMenuModal(null)}>×</button>
                </div>
                <form onSubmit={handleSaveMenu} className="modal-form">
                  <div className="form-grid">
                    <label className="span-2">
                      Nama Menu *
                      <input
                        required
                        value={menuForm.name}
                        onChange={e => setMenuForm({ ...menuForm, name: e.target.value })}
                        placeholder="Contoh: Bebek Goreng Sambal Korek"
                      />
                    </label>
                    <label>
                      Kategori *
                      <input
                        required
                        list="category-suggestions"
                        value={menuForm.category}
                        onChange={e => setMenuForm({ ...menuForm, category: e.target.value })}
                        placeholder="Pilih atau ketik kategori..."
                      />
                      <datalist id="category-suggestions">
                        <option value="Paket" />
                        <option value="Lauk Satuan" />
                        <option value="Minuman" />
                        <option value="Tambahan" />
                        <option value="Lainnya" />
                        {categories.map(c => <option key={c} value={c} />)}
                      </datalist>
                    </label>
                    <label>
                      Harga Satuan (Rp) *
                      <input
                        required
                        type="number"
                        min="0"
                        step="500"
                        value={menuForm.price}
                        onChange={e => setMenuForm({ ...menuForm, price: e.target.value })}
                      />
                    </label>
                    <label>
                      Stok
                      <input
                        type="number"
                        min="0"
                        value={menuForm.stock}
                        onChange={e => setMenuForm({ ...menuForm, stock: e.target.value })}
                      />
                    </label>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={menuForm.active}
                        onChange={e => setMenuForm({ ...menuForm, active: e.target.checked })}
                      />
                      Menu Aktif (Dapat Dipesan)
                    </label>
                    <label className="span-2">
                      Deskripsi Menu
                      <textarea
                        rows="2"
                        value={menuForm.description}
                        onChange={e => setMenuForm({ ...menuForm, description: e.target.value })}
                        placeholder="Contoh: Daging bebek empuk disajikan dengan serundeng gurih dan sambal pedas."
                      />
                    </label>
                    <label className="span-2">
                      URL Foto Menu (Opsional)
                      <input value={menuForm.image_url} onChange={e => setMenuForm({ ...menuForm, image_url: e.target.value })} placeholder="https://..." />
                      <small className="field-hint">Kosongkan jika belum ada foto. Web pelanggan otomatis menampilkan desain bersih tanpa foto.</small>
                    </label>
                    <label className="span-2">
                      Alias / Variasi Nama Bot (Pisahkan dengan koma)
                      <input
                        value={menuForm.aliasesText}
                        onChange={e => setMenuForm({ ...menuForm, aliasesText: e.target.value })}
                        placeholder="Contoh: bebek, bebek goreng, bebek madura"
                      />
                      <small className="field-hint">Kata kunci alternatif agar bot WhatsApp langsung mengenali pesanan pelanggan.</small>
                    </label>
                  </div>
                  <div className="modal-actions">
                    <button type="button" className="btn-secondary" onClick={() => setMenuModal(null)}>Batal</button>
                    <button type="submit" className="action-btn-primary" disabled={saving}>
                      {menuModal.mode === 'create' ? 'Tambah Menu' : 'Simpan Perubahan'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Cabang Restoran */}
      {tab === 'branches' && (
        <section className="data-panel settings-panel">
          <div className="panel-heading settings-heading">
            <div>
              <p className="eyebrow">PENGATURAN CABANG</p>
              <h2>Manajemen Cabang Restoran</h2>
              <p className="catalog-summary">{branches.length} cabang · {branches.filter(b => b.is_open).length} buka · {branches.filter(b => !b.is_open).length} tutup</p>
            </div>
            <button type="button" className="action-btn-primary" onClick={openAddBranch}>
              <PlusCircle size={15} /> Tambah Cabang
            </button>
          </div>

          <div className="branches-grid">
            {branches.map(branch => (
              <div key={branch.id} className={`branch-card ${branch.is_open ? 'is-open' : 'is-closed'}`}>
                <div className="branch-card-header">
                  <div>
                    <h3>{branch.name}</h3>
                    <span className="branch-id-code">ID: {branch.id}</span>
                  </div>
                  <span className={`branch-status-badge ${branch.is_open ? 'open' : 'closed'}`}>
                    {branch.is_open ? 'Buka' : 'Tutup'}
                  </span>
                </div>

                <div className={`branch-card-address ${branch.address ? '' : 'empty'}`}>
                  <MapPin size={14} />
                  {branch.address ? <span>{branch.address}</span> : <><span>Alamat cabang belum diisi</span><button type="button" className="branch-address-edit" onClick={() => openEditBranch(branch)} disabled={saving}>Isi alamat →</button></>}
                </div>

                <p className="branch-card-desc">{branch.is_open ? 'Menerima pesanan Web & WhatsApp' : 'Pesanan sementara dialihkan ke cabang lain'}</p>
                <div className="branch-card-actions">
                  <button
                    type="button"
                    className={`toggle-open-btn ${branch.is_open ? 'action-close' : 'action-open'}`}
                    onClick={() => toggleBranchOpen(branch)}
                    disabled={saving}
                  >
                    <Power size={14} />
                    <span>{branch.is_open ? 'Tutup Sementara' : 'Buka Cabang'}</span>
                  </button>
                  <div className="branch-card-icon-actions">
                    <button type="button" className="btn-icon" onClick={() => openEditBranch(branch)} title="Edit Cabang & Alamat" aria-label={`Edit ${branch.name}`} disabled={saving}>
                      <Edit2 size={15} />
                    </button>
                    <button type="button" className="btn-icon danger" onClick={() => handleDeleteBranch(branch)} title="Hapus Cabang" aria-label={`Hapus ${branch.name}`} disabled={saving}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
            {!branches.length && (
              <p className="field-help">Belum ada cabang terdaftar. Silakan tambahkan cabang baru.</p>
            )}
          </div>

          {/* Modal Add / Edit Branch */}
          {branchModal && (
            <div className="modal-overlay" onClick={() => setBranchModal(null)}>
              <div className="modal-dialog small" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                  <h3>{branchModal.mode === 'edit' ? 'Edit Cabang Restoran' : 'Tambah Cabang Baru'}</h3>
                  <button type="button" className="close-btn" onClick={() => setBranchModal(null)}>×</button>
                </div>
                <form onSubmit={handleSaveBranch} className="modal-form">
                  <label>
                    Nama Cabang *
                    <input
                      required
                      value={branchForm.name}
                      onChange={e => setBranchForm({ ...branchForm, name: e.target.value })}
                      placeholder="Contoh: Cabang Selatan"
                    />
                  </label>
                  <label style={{ marginTop: 12 }}>
                    ID / Kata Kunci Cabang {branchModal.mode === 'edit' ? '*' : '(Opsional)'}
                    <input
                      required={branchModal.mode === 'edit'}
                      value={branchForm.id}
                      onChange={e => setBranchForm({ ...branchForm, id: e.target.value.toLowerCase() })}
                      placeholder="Contoh: selatan, pusat, suhat"
                    />
                    <small className="field-hint">
                      Kode singkat huruf kecil (lowercase). Dipakai sebagai identitas cabang &amp; kata kunci saat pelanggan memilih cabang lewat chat WhatsApp.
                    </small>
                  </label>
                  <label style={{ marginTop: 12 }}>
                    Alamat Lengkap Cabang
                    <textarea
                      rows="3"
                      value={branchForm.address}
                      onChange={e => setBranchForm({ ...branchForm, address: e.target.value })}
                      placeholder="Contoh: Jl. Sudirman No. 45, Kec. Klojen, Kota Malang"
                    />
                  </label>
                  <label className="checkbox-label" style={{ marginTop: 12 }}>
                    <input
                      type="checkbox"
                      checked={branchForm.is_open}
                      onChange={e => setBranchForm({ ...branchForm, is_open: e.target.checked })}
                    />
                    {branchModal.mode === 'edit' ? 'Status Cabang: Sedang Buka' : 'Status Awal: Langsung Buka'}
                  </label>
                  <div className="modal-actions">
                    <button type="button" className="btn-secondary" onClick={() => setBranchModal(null)}>Batal</button>
                    <button type="submit" className="action-btn-primary" disabled={saving}>
                      {branchModal.mode === 'edit' ? 'Simpan Perubahan' : 'Simpan Cabang'}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Tab 3: Info Usaha */}
      {tab === 'info' && (
        <section className="data-panel settings-panel">
          <div className="panel-heading settings-heading">
            <div><p className="eyebrow">INFORMASI BISNIS</p><h2>Jam buka &amp; lokasi</h2></div>
          </div>
          <form className="settings-form" onSubmit={saveSettings}>
            <label>Nama Usaha<input value={settings.business_name || ''} onChange={e => setSettings({ ...settings, business_name: e.target.value })} /></label>
            <label>Nomor Telepon / WhatsApp Usaha<input value={settings.phone || ''} onChange={e => setSettings({ ...settings, phone: e.target.value })} /></label>
            <label>Instagram<input value={settings.instagram || ''} onChange={e => setSettings({ ...settings, instagram: e.target.value })} placeholder="Contoh: @sambaljoelid" /></label>
            <label>Email Usaha<input value={settings.email || ''} onChange={e => setSettings({ ...settings, email: e.target.value })} placeholder="Contoh: halo@sambaljoelid.com" /></label>
            <label>Website<input value={settings.website || ''} onChange={e => setSettings({ ...settings, website: e.target.value })} placeholder="https://" /></label>
            <label>Jam Buka<input value={settings.opening_hours || ''} onChange={e => setSettings({ ...settings, opening_hours: e.target.value })} placeholder="Setiap hari 09.00–21.00" /></label>
            <label>Alamat<input value={settings.address || ''} onChange={e => setSettings({ ...settings, address: e.target.value })} placeholder="Jl. ..." /></label>
            <button className="action-btn-primary" style={{ justifySelf: 'start', marginTop: 10 }} disabled={saving}>Simpan Informasi Usaha</button>
          </form>
        </section>
      )}

      {/* Tab 4: Template Bot */}
      <ConfirmDialog confirm={confirmation} onClose={()=>setConfirmation(null)} busy={saving||purgingInactive} />
      {tab === 'templates' && (
        <section className="data-panel settings-panel">
          <div className="panel-heading settings-heading">
            <div>
              <p className="eyebrow">INTEGRASI BOT WHATSAPP</p>
              <h2>Template pesan bot</h2>
            </div>
            <div className="template-heading-actions">
              <span className="panel-count">{Object.keys(templates).length} template</span>
              <button
                type="button"
                className="action-btn-primary"
                onClick={saveAllTemplates}
                disabled={saving}
              >
                Simpan Perubahan{dirtyTemplateKeys.length > 0 ? ` (${dirtyTemplateKeys.length})` : ''}
              </button>
            </div>
          </div>
          <div className="settings-rows">
            {Object.entries(templates).map(([key, content]) => {
              const currentVal = templateDrafts[key] ?? content;
              const isDirty = currentVal !== content;
              return (
                <div className={`settings-row ${isDirty ? 'is-dirty' : ''}`} key={key}>
                  <div className="settings-row-head">
                    <div className="template-key-group">
                      <b>{key}</b>
                      {isDirty && <span className="template-dirty-badge">Belum disimpan</span>}
                    </div>
                    <button
                      type="button"
                      className={`template-save-btn ${isDirty ? 'dirty' : ''}`}
                      onClick={() => saveTemplate(key, currentVal)}
                      disabled={saving}
                    >
                      Simpan Perubahan
                    </button>
                  </div>
                  <label>
                    Isi template balasan
                    <textarea
                      value={currentVal}
                      onChange={e => setTemplateDrafts(prev => ({ ...prev, [key]: e.target.value }))}
                    />
                  </label>
                </div>
              );
            })}
            {!Object.keys(templates).length && <p className="field-help">Template akan muncul di sini setelah diinisialisasi backend.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
