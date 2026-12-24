import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  MessageSquare,
  Plus,
  Search,
  Send,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { request } from '../api/client.js';
import { useWhatsAppRealtime } from '../hooks/useWhatsAppRealtime.js';

const DEFAULT_TEMPLATES = [
  {
    id: 'greeting',
    label: 'Halo Kak, terima kasih sudah menghu...',
    content: 'Halo Kak, terima kasih sudah menghubungi Sambal Joelid! 🌶️ Ada yang bisa kami bantu hari ini?',
  },
  {
    id: 'delivery_web',
    label: 'Untuk pesan antar, Kakak bisa pesan l...',
    content: 'Untuk pesan antar, Kakak bisa pesan langsung melalui website kami di https://sambal-joelid.vercel.app ya Kak 😊',
  },
  {
    id: 'apology_complaint',
    label: 'Mohon maaf atas ketidaknyamananny...',
    content: 'Mohon maaf atas ketidaknyamanannya ya, Kak 🙏 Keluhan Kakak sudah kami catat dan sedang kami tindak lanjuti.',
  },
  {
    id: 'thank_you',
    label: 'Terima kasih sudah memesan di Sambal...',
    content: 'Terima kasih sudah memesan di Sambal Joelid, Kak! Semoga suka dengan hidangannya dan ditunggu pesanan berikutnya ya 🌶️😊',
  },
];

const WAHA_OFFLINE_MESSAGE =
  'Server WAHA tidak bisa dihubungi. Cek apakah WAHA menyala dan WAHA_BASE_URL benar. Pesan baru tidak masuk dan balasan tidak terkirim sampai ini beres.';

function parseSqliteDate(value) {
  if (!value) return null;
  const raw = String(value);
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatListTime(value) {
  const date = parseSqliteDate(value);
  if (!date) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date
      .toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false })
      .replace(':', '.');
  }
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
}

function formatBubbleTime(value) {
  const date = parseSqliteDate(value);
  if (!date) return '';
  return date
    .toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(':', '.');
}

function formatDateDivider(value) {
  const date = parseSqliteDate(value);
  if (!date) return '';
  return date.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function dayKey(value) {
  const date = parseSqliteDate(value);
  if (!date) return 'unknown';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function getInitial(name) {
  const cleaned = String(name || '').trim();
  if (!cleaned) return 'P';
  return cleaned[0].toUpperCase();
}

function getStatusMeta(conv) {
  if (!conv) return { key: 'NEEDS_REPLY', label: 'Perlu dibalas', className: 'needs-reply' };
  if (conv.is_resolved || conv.ui_status === 'RESOLVED') {
    return { key: 'RESOLVED', label: 'Selesai', className: 'resolved' };
  }
  if (conv.ui_status === 'AI_ACTIVE' || (conv.state === 'AI_ACTIVE' && conv.last_message_sender !== 'CUSTOMER')) {
    return { key: 'AI_ACTIVE', label: 'AI aktif', className: 'ai-active' };
  }
  return { key: 'NEEDS_REPLY', label: 'Perlu dibalas', className: 'needs-reply' };
}

function formatRupiah(amount) {
  const value = Number(amount);
  return `Rp ${Number.isFinite(value) ? value.toLocaleString('id-ID') : '0'}`;
}

const ORDER_STATUS_LABELS = {
  NEW: 'Baru',
  CONFIRMED: 'Dikonfirmasi',
  PROCESSING: 'Diproses',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

const ORDER_ACTION_LABELS = {
  CONFIRMED: 'Konfirmasi',
  PROCESSING: 'Proses',
  COMPLETED: 'Selesai',
  CANCELLED: 'Batalkan',
};

const COMPLAINT_STATUS_LABELS = {
  NEW: 'Baru',
  IN_REVIEW: 'Ditinjau',
  IN_PROGRESS: 'Ditangani',
  RESOLVED: 'Selesai',
  CLOSED: 'Ditutup',
};

function formatPreview(conv) {
  const text = String(conv?.last_message_content || '').trim();
  if (!text) return 'Belum ada pesan';
  if (conv.last_message_sender === 'ADMIN') return `Kamu: ${text}`;
  if (conv.last_message_sender === 'AI') return `AI: ${text}`;
  return text;
}

export default function WhatsAppPanel() {
  const [conversations, setConversations] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [activeConv, setActiveConv] = useState(null);
  const [messages, setMessages] = useState([]);
  const [templates, setTemplates] = useState(DEFAULT_TEMPLATES);
  const [health, setHealth] = useState({ connected: false, checked: false, message: WAHA_OFFLINE_MESSAGE });

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState('ALL'); // ALL | NEEDS_REPLY | RESOLVED
  const [sortDesc, setSortDesc] = useState(true);

  const [replyDraft, setReplyDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSaved, setNotesSaved] = useState(false);
  const [updatingState, setUpdatingState] = useState(false);
  const [updatingResolve, setUpdatingResolve] = useState(false);
  const [mobileView, setMobileView] = useState('list'); // list | chat | info
  const [panelError, setPanelError] = useState('');
  const [showTplModal, setShowTplModal] = useState(false);
  const [tplTab, setTplTab] = useState('quick'); // quick | bot
  const [botTemplates, setBotTemplates] = useState([]);
  const [branches, setBranches] = useState([]);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [newBranchOpen, setNewBranchOpen] = useState(true);
  const [newTplLabel, setNewTplLabel] = useState('');
  const [newTplContent, setNewTplContent] = useState('');
  const [tplBusy, setTplBusy] = useState(false);
  const [tplNotice, setTplNotice] = useState('');
  const [orders, setOrders] = useState([]);
  const [complaints, setComplaints] = useState([]);
  const [complaintBusyId, setComplaintBusyId] = useState(null);
  const [showComplaintsModal, setShowComplaintsModal] = useState(false);
  const [orderPeriod, setOrderPeriod] = useState('today'); // today | 7d | 30d | all
  const [showOrdersModal, setShowOrdersModal] = useState(false);
  const [orderBusyId, setOrderBusyId] = useState(null);
  const [orderNotice, setOrderNotice] = useState('');

  const bottomRef = useRef(null);
  const textareaRef = useRef(null);
  const selectedIdRef = useRef(null);
  const activeNotesIdRef = useRef(null);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const loadHealth = useCallback(() => {
    request('/panel/whatsapp/health')
      .then((res) => {
        setHealth({
          connected: Boolean(res?.connected),
          checked: true,
          message: res?.message || WAHA_OFFLINE_MESSAGE,
        });
      })
      .catch(() => {
        setHealth({
          connected: false,
          checked: true,
          message: WAHA_OFFLINE_MESSAGE,
        });
      });
  }, []);

  const loadTemplates = useCallback(() => {
    request('/panel/whatsapp/templates')
      .then((res) => {
        if (Array.isArray(res?.data)) setTemplates(res.data);
      })
      .catch(() => {});
  }, []);

  const loadBotTemplates = useCallback(() => {
    request('/panel/whatsapp/bot-templates')
      .then((res) => {
        if (Array.isArray(res?.data)) setBotTemplates(res.data);
      })
      .catch(() => {});
  }, []);

  const loadBranches = useCallback(() => {
    request('/panel/whatsapp/branches')
      .then((res) => {
        if (Array.isArray(res?.data)) setBranches(res.data);
      })
      .catch((err) => setTplNotice(err?.message || 'Gagal memuat daftar cabang.'));
  }, []);

  const loadOrders = useCallback((period = orderPeriod) => {
    request(`/panel/whatsapp/orders?period=${encodeURIComponent(period)}`)
      .then((res) => {
        if (Array.isArray(res?.data)) setOrders(res.data);
      })
      .catch(() => {});
  }, [orderPeriod]);

  const loadComplaints = useCallback((period = orderPeriod) => {
    request(`/panel/whatsapp/complaints?period=${encodeURIComponent(period)}`)
      .then((res) => {
        if (Array.isArray(res?.data)) setComplaints(res.data);
      })
      .catch(() => {});
  }, [orderPeriod]);

  const loadConversations = useCallback(() => {
    request('/panel/whatsapp/conversations')
      .then((res) => {
        const list = Array.isArray(res?.data) ? res.data : [];
        setConversations(list);
        setPanelError('');
      })
      .catch((err) => {
        setPanelError(err?.message || 'Gagal memuat daftar percakapan.');
      });
  }, []);

  const loadConversationDetail = useCallback((id, { syncNotes = false } = {}) => {
    if (!id) return;
    request(`/panel/whatsapp/conversations/${id}`)
      .then((conv) => {
        if (Number(selectedIdRef.current) !== Number(id)) return;
        setActiveConv(conv);
        setMessages(Array.isArray(conv.messages) ? conv.messages : []);
        if (syncNotes || activeNotesIdRef.current !== conv.id) {
          setNotesDraft(conv.internal_notes || '');
          activeNotesIdRef.current = conv.id;
          setNotesSaved(false);
        }
      })
      .catch((err) => {
        setPanelError(err?.message || 'Gagal memuat detail percakapan.');
      });
  }, []);

  useEffect(() => {
    loadHealth();
    loadTemplates();
    loadConversations();
    loadOrders();
    loadComplaints();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      loadHealth();
      loadConversations();
      loadOrders();
      loadComplaints();
      if (selectedIdRef.current) loadConversationDetail(selectedIdRef.current);
    }, 5000);
    return () => clearInterval(interval);
  }, [loadHealth, loadTemplates, loadConversations, loadOrders, loadComplaints, loadConversationDetail]);

  const handleRealtime = useCallback((payload) => {
    loadConversations();
    if (!payload?.conversationId || Number(payload.conversationId) === Number(selectedIdRef.current)) {
      if (selectedIdRef.current) loadConversationDetail(selectedIdRef.current);
    }
  }, [loadConversations, loadConversationDetail]);

  useWhatsAppRealtime(handleRealtime);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedId]);

  const selectConversation = (conv) => {
    setSelectedId(conv.id);
    setActiveConv(conv);
    setMessages([]);
    setNotesDraft(conv.internal_notes || '');
    activeNotesIdRef.current = conv.id;
    setNotesSaved(false);
    setMobileView('chat');
    loadConversationDetail(conv.id, { syncNotes: true });
  };

  const counts = useMemo(() => {
    let needsReply = 0;
    let resolved = 0;
    for (const c of conversations) {
      const meta = getStatusMeta(c);
      if (meta.key === 'RESOLVED') resolved += 1;
      else if (meta.key === 'NEEDS_REPLY') needsReply += 1;
    }
    return { all: conversations.length, needsReply, resolved };
  }, [conversations]);

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = conversations.filter((c) => {
      const meta = getStatusMeta(c);
      if (filterTab === 'NEEDS_REPLY' && meta.key !== 'NEEDS_REPLY') return false;
      if (filterTab === 'RESOLVED' && meta.key !== 'RESOLVED') return false;
      if (!q) return true;
      const haystack = `${c.display_name || ''} ${c.customer_name || ''} ${c.masked_phone || ''}`.toLowerCase();
      return haystack.includes(q);
    });
    list.sort((a, b) => {
      const ta = parseSqliteDate(a.last_activity_at || a.last_message_at || a.created_at)?.getTime() || 0;
      const tb = parseSqliteDate(b.last_activity_at || b.last_message_at || b.created_at)?.getTime() || 0;
      return sortDesc ? tb - ta || b.id - a.id : ta - tb || a.id - b.id;
    });
    return list;
  }, [conversations, filterTab, search, sortDesc]);

  const groupedMessages = useMemo(() => {
    const groups = [];
    for (const msg of messages) {
      const key = dayKey(msg.created_at);
      const last = groups.at(-1);
      if (!last || last.key !== key) {
        groups.push({ key, label: formatDateDivider(msg.created_at), items: [msg] });
      } else {
        last.items.push(msg);
      }
    }
    return groups;
  }, [messages]);

  const sendReply = async (event) => {
    event?.preventDefault();
    if (!selectedId || !replyDraft.trim() || sending) return;
    const text = replyDraft.trim();
    setSending(true);
    setPanelError('');
    try {
      const res = await request(`/panel/whatsapp/conversations/${selectedId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: text }),
      });
      setReplyDraft('');
      if (res?.message) {
        setMessages((prev) => [...prev, res.message]);
      } else {
        loadConversationDetail(selectedId);
      }
      setActiveConv((prev) => (prev ? { ...prev, state: 'ADMIN_ACTIVE', is_resolved: false } : prev));
      loadConversations();
    } catch (err) {
      setPanelError(err?.message || 'Gagal mengirim pesan.');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendReply();
    }
  };

  const applyTemplate = (content) => {
    setReplyDraft(content);
    textareaRef.current?.focus();
  };

  const changeMode = async (event) => {
    if (!selectedId || updatingState) return;
    const nextState = event.target.value;
    const prevState = activeConv?.state;
    setUpdatingState(true);
    setActiveConv((prev) => (prev ? { ...prev, state: nextState } : prev));
    try {
      await request(`/panel/whatsapp/conversations/${selectedId}/state`, {
        method: 'PATCH',
        body: JSON.stringify({ state: nextState }),
      });
      loadConversations();
      loadConversationDetail(selectedId);
    } catch (err) {
      setActiveConv((prev) => (prev ? { ...prev, state: prevState } : prev));
      setPanelError(err?.message || 'Gagal mengubah mode percakapan.');
    } finally {
      setUpdatingState(false);
    }
  };

  const toggleResolve = async () => {
    if (!selectedId || !activeConv || updatingResolve) return;
    const nextResolved = !activeConv.is_resolved;
    setUpdatingResolve(true);
    try {
      await request(`/panel/whatsapp/conversations/${selectedId}/resolve`, {
        method: 'PATCH',
        body: JSON.stringify({ resolved: nextResolved }),
      });
      setActiveConv((prev) => (prev ? { ...prev, is_resolved: nextResolved, ...(nextResolved ? { state: 'AI_ACTIVE' } : {}) } : prev));
      loadConversations();
      loadConversationDetail(selectedId);
    } catch (err) {
      setPanelError(err?.message || 'Gagal memperbarui status percakapan.');
    } finally {
      setUpdatingResolve(false);
    }
  };

  const saveNotes = async () => {
    if (!selectedId || savingNotes) return;
    setSavingNotes(true);
    setNotesSaved(false);
    try {
      await request(`/panel/whatsapp/conversations/${selectedId}/notes`, {
        method: 'PATCH',
        body: JSON.stringify({ internalNotes: notesDraft }),
      });
      setActiveConv((prev) => (prev ? { ...prev, internal_notes: notesDraft } : prev));
      setNotesSaved(true);
      loadConversations();
    } catch (err) {
      setPanelError(err?.message || 'Gagal menyimpan catatan internal.');
    } finally {
      setSavingNotes(false);
    }
  };

  const openTemplateModal = () => {
    setTplNotice('');
    setShowTplModal(true);
    loadTemplates();
    loadBotTemplates();
  };

  const addQuickTemplate = async (e) => {
    e.preventDefault();
    if (!newTplContent.trim() || tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      const res = await request('/panel/whatsapp/templates', {
        method: 'POST',
        body: JSON.stringify({
          label: newTplLabel.trim() || undefined,
          content: newTplContent.trim(),
        }),
      });
      if (Array.isArray(res?.data)) setTemplates(res.data);
      setNewTplLabel('');
      setNewTplContent('');
      setTplNotice('Template balasan cepat ditambahkan.');
    } catch (err) {
      setTplNotice(err?.message || 'Gagal menambah template.');
    } finally {
      setTplBusy(false);
    }
  };

  const updateQuickTemplate = async (id, label, content) => {
    if (!content.trim() || tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      const res = await request(`/panel/whatsapp/templates/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ label: label.trim() || undefined, content: content.trim() }),
      });
      if (Array.isArray(res?.data)) setTemplates(res.data);
      setTplNotice('Template balasan cepat disimpan.');
    } catch (err) {
      setTplNotice(err?.message || 'Gagal menyimpan template.');
    } finally {
      setTplBusy(false);
    }
  };

  const deleteQuickTemplate = async (id) => {
    if (tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      const res = await request(`/panel/whatsapp/templates/${id}`, { method: 'DELETE' });
      if (Array.isArray(res?.data)) setTemplates(res.data);
      setTplNotice('Template dihapus.');
    } catch (err) {
      setTplNotice(err?.message || 'Gagal menghapus template.');
    } finally {
      setTplBusy(false);
    }
  };

  const updateBotTemplate = async (key, content) => {
    if (!content.trim() || tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      await request(`/panel/whatsapp/bot-templates/${key}`, {
        method: 'PUT',
        body: JSON.stringify({ content: content.trim() }),
      });
      setTplNotice(`Template bot "${key}" berhasil disimpan.`);
    } catch (err) {
      setTplNotice(err?.message || 'Gagal menyimpan template bot.');
    } finally {
      setTplBusy(false);
    }
  };

  const deleteBotTemplate = async (key) => {
    if (tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      const res = await request(`/panel/whatsapp/bot-templates/${key}`, { method: 'DELETE' });
      if (Array.isArray(res?.data)) setBotTemplates(res.data);
      setTplNotice(`Template bot "${key}" dihapus.`);
    } catch (err) {
      setTplNotice(err?.message || 'Gagal menghapus template bot.');
    } finally {
      setTplBusy(false);
    }
  };

  const createBranch = async (event) => {
    event.preventDefault();
    if (!newBranchName.trim() || tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      await request('/panel/whatsapp/branches', {
        method: 'POST',
        body: JSON.stringify({ name: newBranchName.trim(), address: newBranchAddress.trim(), is_open: newBranchOpen }),
      });
      setNewBranchName('');
      setNewBranchAddress('');
      setNewBranchOpen(true);
      setTplNotice('Cabang berhasil ditambahkan.');
      loadBranches();
    } catch (err) {
      setTplNotice(err?.message || 'Gagal menambahkan cabang.');
    } finally {
      setTplBusy(false);
    }
  };

  const updateBranch = async (branch, changes) => {
    if (tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      const res = await request(`/panel/whatsapp/branches/${encodeURIComponent(branch.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(changes),
      });
      if (res?.data) setBranches((prev) => prev.map((item) => (item.id === branch.id ? res.data : item)));
      setTplNotice(`Cabang "${branch.name}" diperbarui.`);
    } catch (err) {
      setTplNotice(err?.message || 'Gagal memperbarui cabang.');
    } finally {
      setTplBusy(false);
    }
  };

  const deleteBranch = async (branch) => {
    if (tplBusy) return;
    setTplBusy(true);
    setTplNotice('');
    try {
      const res = await request(`/panel/whatsapp/branches/${encodeURIComponent(branch.id)}`, { method: 'DELETE' });
      setTplNotice(res?.archived ? `Cabang "${branch.name}" diarsipkan karena memiliki riwayat.` : `Cabang "${branch.name}" dihapus.`);
      loadBranches();
    } catch (err) {
      setTplNotice(err?.message || 'Gagal menghapus cabang.');
    } finally {
      setTplBusy(false);
    }
  };

  const updateOrderStatus = async (orderId, nextStatus) => {
    if (orderBusyId) return;
    setOrderBusyId(orderId);
    setOrderNotice('');
    try {
      await request(`/panel/whatsapp/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, notifyCustomer: true }),
      });
      setOrderNotice(`Status pesanan diperbarui ke "${ORDER_STATUS_LABELS[nextStatus] || nextStatus}".`);
      loadOrders();
      if (selectedIdRef.current) loadConversationDetail(selectedIdRef.current);
    } catch (err) {
      setOrderNotice(err?.message || 'Gagal memperbarui status pesanan.');
    } finally {
      setOrderBusyId(null);
    }
  };

  const updateComplaintStatus = async (complaintId, nextStatus) => {
    if (complaintBusyId) return;
    setComplaintBusyId(complaintId);
    setOrderNotice('');
    try {
      await request(`/panel/whatsapp/complaints/${complaintId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, notifyCustomer: true }),
      });
      setOrderNotice(`Status keluhan diperbarui ke "${COMPLAINT_STATUS_LABELS[nextStatus] || nextStatus}".`);
      loadComplaints();
    } catch (err) {
      setOrderNotice(err?.message || 'Gagal memperbarui status keluhan.');
    } finally {
      setComplaintBusyId(null);
    }
  };

  const openChatFromOrder = (convId) => {
    if (!convId) return;
    const found = conversations.find((c) => Number(c.id) === Number(convId));
    setShowOrdersModal(false);
    setShowComplaintsModal(false);
    if (found) {
      selectConversation(found);
    } else {
      setSelectedId(convId);
      setMobileView('chat');
      loadConversationDetail(convId, { syncNotes: true });
    }
  };

  const activeOrderCount = useMemo(
    () => orders.filter((o) => ['NEW', 'CONFIRMED', 'PROCESSING'].includes(o.status)).length,
    [orders]
  );

  const activeStatus = getStatusMeta(activeConv);
  const notesChanged = activeConv ? notesDraft !== (activeConv.internal_notes || '') : false;
  const isAdminMode = activeConv?.state === 'ADMIN_ACTIVE' || activeConv?.state === 'WAITING_ADMIN';

  return (
    <div className="wa-page">
      <header className="wa-hero">
        <div className="wa-hero-copy">
          <h1>WhatsApp</h1>
          <p>Baca dan balas pesan pelanggan dari sini. Pesan baru muncul sendiri tiap beberapa detik.</p>
        </div>
        <div className="wa-hero-actions">
          <button
            type="button"
            className="wa-manage-tpl-btn"
            onClick={() => { setOrderNotice(''); setShowOrdersModal(true); loadOrders(); }}
          >
            <ShoppingBag size={14} />
            <span>Pesanan WA</span>
            {activeOrderCount > 0 && <em className="wa-hero-badge">{activeOrderCount}</em>}
          </button>
          <button
            type="button"
            className="wa-manage-tpl-btn"
            onClick={() => { setOrderNotice(''); setShowComplaintsModal(true); loadComplaints(); }}
          >
            <MessageSquare size={14} />
            <span>Keluhan WA</span>
            {complaints.filter((item) => !['RESOLVED', 'CLOSED'].includes(item.status)).length > 0 && (
              <em className="wa-hero-badge">{complaints.filter((item) => !['RESOLVED', 'CLOSED'].includes(item.status)).length}</em>
            )}
          </button>
          <button type="button" className="wa-manage-tpl-btn" onClick={openTemplateModal}>
            <SlidersHorizontal size={14} />
            <span>Atur Template</span>
          </button>
          <span className={`wa-conn-pill ${health.connected ? 'online' : 'offline'}`}>
            {health.connected ? 'Terhubung' : 'Terputus'}
          </span>
        </div>
      </header>

      {health.checked && !health.connected && (
        <div className="wa-alert-banner" role="alert">
          <WifiOff size={18} aria-hidden="true" />
          <span>{health.message || WAHA_OFFLINE_MESSAGE}</span>
        </div>
      )}

      {panelError && (
        <div className="wa-alert-banner" role="alert">
          <span>{panelError}</span>
        </div>
      )}

      <section
        className={`wa-board ${activeConv ? 'has-selection' : 'empty-selection'} mobile-${mobileView}`}
        aria-label="Workspace WhatsApp"
      >
        {/* Left pane: Conversations list */}
        <aside className="wa-list-pane">
          <div className="wa-search-wrap">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama atau nomor"
              aria-label="Cari nama atau nomor"
            />
          </div>

          <div className="wa-tabs-row">
            <div className="wa-tabs" role="tablist" aria-label="Filter percakapan">
              <button
                type="button"
                role="tab"
                aria-selected={filterTab === 'ALL'}
                className={filterTab === 'ALL' ? 'active' : ''}
                onClick={() => setFilterTab('ALL')}
              >
                Semua <span>{counts.all}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterTab === 'NEEDS_REPLY'}
                className={filterTab === 'NEEDS_REPLY' ? 'active' : ''}
                onClick={() => setFilterTab('NEEDS_REPLY')}
              >
                Perlu dibalas <span>{counts.needsReply}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterTab === 'RESOLVED'}
                className={filterTab === 'RESOLVED' ? 'active' : ''}
                onClick={() => setFilterTab('RESOLVED')}
              >
                Selesai <span>{counts.resolved}</span>
              </button>
            </div>
            <button
              type="button"
              className="wa-sort-btn"
              onClick={() => setSortDesc((prev) => !prev)}
              title={sortDesc ? 'Urutan: Terbaru dulu' : 'Urutan: Terlama dulu'}
              aria-label={sortDesc ? 'Urutkan terlama dulu' : 'Urutkan terbaru dulu'}
            >
              <ArrowUpDown size={15} />
            </button>
          </div>

          <div className="wa-conversation-list">
            {filteredConversations.map((conv) => {
              const status = getStatusMeta(conv);
              const isSelected = Number(selectedId) === Number(conv.id);
              return (
                <button
                  key={conv.id}
                  type="button"
                  className={`wa-conv-item ${isSelected ? 'selected' : ''}`}
                  onClick={() => selectConversation(conv)}
                >
                  <div className="wa-avatar" aria-hidden="true">
                    {getInitial(conv.display_name || conv.customer_name)}
                  </div>
                  <div className="wa-conv-main">
                    <div className="wa-conv-top">
                      <strong>{conv.display_name || conv.customer_name || 'Pelanggan'}</strong>
                      <time>{formatListTime(conv.last_activity_at || conv.last_message_at || conv.created_at)}</time>
                    </div>
                    <div className="wa-conv-bottom">
                      <span className="wa-conv-preview">{formatPreview(conv)}</span>
                      <em className={`wa-inline-status ${status.className}`}>{status.label}</em>
                    </div>
                  </div>
                </button>
              );
            })}

            {filteredConversations.length === 0 && (
              <div className="wa-list-empty">
                <p>{conversations.length === 0 ? 'Belum ada percakapan masuk.' : 'Tidak ada percakapan yang cocok.'}</p>
              </div>
            )}
          </div>
        </aside>

        {/* Center pane: Empty state or Active chat */}
        {!activeConv ? (
          <div className="wa-empty-pane">
            <div className="wa-empty-icon" aria-hidden="true">
              <MessageSquare size={22} />
            </div>
            <h2>Pilih percakapan</h2>
            <p>Pilih chat di sebelah kiri untuk membaca dan membalas.</p>
          </div>
        ) : (
          <>
            <div className="wa-chat-pane">
              <header className="wa-chat-header">
                <div className="wa-chat-title-group">
                  <button
                    type="button"
                    className="wa-mobile-back"
                    onClick={() => setMobileView('list')}
                    aria-label="Kembali ke daftar percakapan"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div>
                    <h2>{activeConv.display_name || activeConv.customer_name || 'Pelanggan'}</h2>
                    <span>{activeConv.phone_masked_label || 'Nomor disamarkan'}</span>
                  </div>
                </div>
                <div className="wa-chat-header-actions">
                  <button
                    type="button"
                    className="wa-mobile-info-btn"
                    onClick={() => setMobileView('info')}
                  >
                    Info
                  </button>
                  <button
                    type="button"
                    className="wa-resolve-btn"
                    disabled={updatingResolve}
                    onClick={toggleResolve}
                  >
                    {activeConv.is_resolved ? 'Buka kembali' : 'Tandai selesai'}
                  </button>
                </div>
              </header>

              <div className="wa-messages-area">
                {groupedMessages.length === 0 && (
                  <div className="wa-thread-empty">Belum ada pesan dalam percakapan ini.</div>
                )}

                {groupedMessages.map((group) => (
                  <div key={group.key} className="wa-day-group">
                    <div className="wa-date-divider">
                      <span>{group.label}</span>
                    </div>
                    {group.items.map((msg) => {
                      const isOutgoing = msg.direction === 'OUTBOUND' || msg.sender_type !== 'CUSTOMER';
                      const isFailed = msg.delivery_status === 'FAILED';
                      return (
                        <div
                          key={msg.id || msg.waha_message_id}
                          className={`wa-msg-row ${isOutgoing ? 'outgoing' : 'incoming'}`}
                        >
                          <div className={`wa-bubble ${isOutgoing ? 'outgoing' : 'incoming'} ${isFailed ? 'failed' : ''}`}>
                            <div className="wa-bubble-body">
                              <p>{msg.content}</p>
                              <div className="wa-bubble-meta">
                                <time>{formatBubbleTime(msg.created_at)}</time>
                                {isFailed && <strong className="wa-failed-tag">Gagal terkirim</strong>}
                              </div>
                            </div>
                            {isFailed && (
                              <div className="wa-failed-reason">
                                {msg.error_message || WAHA_OFFLINE_MESSAGE}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>

              <div className="wa-templates-bar" aria-label="Template balasan cepat">
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="wa-template-chip"
                    onClick={() => applyTemplate(tpl.content)}
                    title={tpl.content}
                  >
                    {tpl.label || tpl.content}
                  </button>
                ))}
              </div>

              <form className="wa-compose-form" onSubmit={sendReply}>
                <textarea
                  ref={textareaRef}
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Tulis balasan..."
                  maxLength={2000}
                  disabled={sending}
                  rows={2}
                />
                <button
                  type="submit"
                  className="wa-send-btn"
                  disabled={sending || !replyDraft.trim()}
                >
                  <Send size={16} />
                  <span>{sending ? 'Mengirim...' : 'Kirim'}</span>
                </button>
              </form>
            </div>

            {/* Right pane: Details & Internal Notes */}
            <aside className="wa-info-pane">
              <div className="wa-info-mobile-bar">
                <button
                  type="button"
                  className="wa-mobile-back"
                  onClick={() => setMobileView('chat')}
                  aria-label="Kembali ke percakapan"
                >
                  <ArrowLeft size={18} />
                </button>
                <span>Info percakapan</span>
              </div>

              <div className="wa-info-header">
                <h3>{activeConv.display_name || activeConv.customer_name || 'Pelanggan'}</h3>
                <span>{activeConv.phone_masked_label || 'Nomor disamarkan'}</span>
              </div>

              <dl className="wa-info-stats">
                <div>
                  <dt>Status</dt>
                  <dd>
                    <span className={`wa-status-pill ${activeStatus.className}`}>
                      {activeStatus.label}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Batas balas</dt>
                  <dd><strong>Tanpa batas</strong></dd>
                </div>
              </dl>

              <hr className="wa-info-divider" />

              <div className="wa-info-block">
                <label htmlFor="wa-mode-select">Mode percakapan</label>
                <select
                  id="wa-mode-select"
                  value={isAdminMode ? 'ADMIN_ACTIVE' : 'AI_ACTIVE'}
                  onChange={changeMode}
                  disabled={updatingState}
                >
                  <option value="ADMIN_ACTIVE">Admin aktif</option>
                  <option value="AI_ACTIVE">AI aktif</option>
                </select>
                <p className="wa-info-hint">
                  {isAdminMode
                    ? 'AI diam selama admin menangani chat ini.'
                    : 'AI membalas pesan pelanggan secara otomatis.'}
                </p>
              </div>

              <hr className="wa-info-divider" />

              <div className="wa-info-block">
                <label htmlFor="wa-internal-notes">Catatan internal</label>
                <textarea
                  id="wa-internal-notes"
                  value={notesDraft}
                  onChange={(e) => {
                    setNotesDraft(e.target.value);
                    setNotesSaved(false);
                  }}
                  rows={5}
                  maxLength={2000}
                />
                <p className="wa-info-hint">Hanya terlihat oleh admin.</p>
                <button
                  type="button"
                  className="wa-save-notes-btn"
                  disabled={!notesChanged || savingNotes}
                  onClick={saveNotes}
                >
                  {savingNotes ? 'Menyimpan...' : notesSaved ? 'Catatan tersimpan' : 'Simpan catatan'}
                </button>
              </div>

              {Array.isArray(activeConv.orders) && activeConv.orders.length > 0 && (
                <>
                  <hr className="wa-info-divider" />
                  <div className="wa-info-block">
                    <label>Pesanan dari WA ({activeConv.orders.length})</label>
                    <div className="wa-info-orders">
                      {activeConv.orders.map((ord) => (
                        <div key={ord.id} className="wa-info-order-card">
                          <div className="wa-info-order-top">
                            <code>{ord.reference_number}</code>
                            <span className={`wa-order-badge status-${String(ord.status || '').toLowerCase()}`}>
                              {ORDER_STATUS_LABELS[ord.status] || ord.status}
                            </span>
                          </div>
                          <div className="wa-info-order-meta">
                            <span>{ord.branch_name || ord.branch_id}</span>
                            <strong>{formatRupiah(ord.total_amount)}</strong>
                          </div>
                          {Array.isArray(ord.items) && ord.items.length > 0 && (
                            <ul className="wa-info-order-items">
                              {ord.items.map((it) => (
                                <li key={it.id}>{it.quantity}× {it.menu_name_snapshot}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </aside>
          </>
        )}
      </section>

      {showOrdersModal && (
        <div className="wa-modal-backdrop" role="dialog" aria-modal="true" aria-label="Pesanan Masuk dari WhatsApp">
          <div className="wa-modal">
            <div className="wa-modal-header">
              <h2>Pesanan Masuk dari WhatsApp ({orders.length})</h2>
              <button type="button" className="wa-modal-close" onClick={() => setShowOrdersModal(false)} aria-label="Tutup">
                <X size={18} />
              </button>
            </div>
            <div className="wa-modal-tabs" role="tablist" aria-label="Filter periode pesanan">
              {[
                { key: 'today', label: 'Hari ini' },
                { key: '7d', label: '7 hari' },
                { key: '30d', label: '30 hari' },
                { key: 'all', label: 'Semua' },
              ].map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="tab"
                  aria-selected={orderPeriod === p.key}
                  className={orderPeriod === p.key ? 'active' : ''}
                  onClick={() => {
                    setOrderPeriod(p.key);
                    loadOrders(p.key);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="wa-modal-body">
              {orderNotice && <div className="wa-info-hint" style={{ color: '#0f6b36', fontWeight: 600 }}>{orderNotice}</div>}
              {orders.length === 0 ? (
                <p className="wa-info-hint">Belum ada pesanan WhatsApp pada periode ini.</p>
              ) : (
                orders.map((ord) => (
                  <div key={ord.id} className="wa-tpl-card">
                    <div className="wa-tpl-card-head">
                      <div>
                        <code>{ord.reference_number}</code>
                        <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2 }}>
                          {ord.customer_name || 'Pelanggan'} · <span style={{ fontWeight: 400, color: '#5c665f' }}>{ord.masked_phone}</span>
                        </div>
                      </div>
                      <span className={`wa-order-badge status-${String(ord.status || '').toLowerCase()}`}>
                        {ORDER_STATUS_LABELS[ord.status] || ord.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, color: '#5c665f' }}>
                      Cabang: <strong>{ord.branch_name || '-'}</strong> · Total: <strong style={{ color: '#18231c' }}>{formatRupiah(ord.total_amount)}</strong>
                    </div>
                    {Array.isArray(ord.items) && ord.items.length > 0 && (
                      <ul className="wa-info-order-items" style={{ margin: '2px 0' }}>
                        {ord.items.map((it) => (
                          <li key={it.id}>{it.quantity}× {it.menu_name_snapshot} ({formatRupiah(it.subtotal)})</li>
                        ))}
                      </ul>
                    )}
                    {ord.notes && (
                      <div style={{ fontSize: 12, color: '#5c665f' }}>Catatan: {ord.notes}</div>
                    )}
                    <div className="wa-tpl-card-actions" style={{ flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 4 }}>
                      {ord.whatsapp_conversation_id ? (
                        <button
                          type="button"
                          className="wa-save-notes-btn"
                          style={{ marginTop: 0, padding: '6px 12px', fontSize: 12 }}
                          onClick={() => openChatFromOrder(ord.whatsapp_conversation_id)}
                        >
                          Buka Chat
                        </button>
                      ) : <span />}
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {(ord.allowedTransitions || []).map((nextStatus) => (
                          <button
                            key={nextStatus}
                            type="button"
                            className={nextStatus === 'CANCELLED' ? 'wa-btn-danger' : 'wa-btn-primary'}
                            disabled={orderBusyId === ord.id}
                            onClick={() => updateOrderStatus(ord.id, nextStatus)}
                          >
                            {ORDER_ACTION_LABELS[nextStatus] || nextStatus}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showComplaintsModal && (
        <div className="wa-modal-backdrop" role="dialog" aria-modal="true" aria-label="Keluhan Masuk dari WhatsApp">
          <div className="wa-modal">
            <div className="wa-modal-header">
              <h2>Keluhan WhatsApp ({complaints.length})</h2>
              <button type="button" className="wa-modal-close" onClick={() => setShowComplaintsModal(false)} aria-label="Tutup">
                <X size={18} />
              </button>
            </div>
            <div className="wa-modal-body">
              {orderNotice && <div className="wa-info-hint" style={{ color: '#0f6b36', fontWeight: 600 }}>{orderNotice}</div>}
              {complaints.length === 0 ? (
                <p className="wa-info-hint">Belum ada keluhan WhatsApp yang tercatat.</p>
              ) : complaints.map((item) => (
                <div key={item.id} className="wa-tpl-card">
                  <div className="wa-tpl-card-head">
                    <div>
                      <code>{item.reference_number}</code>
                      <div style={{ fontSize: 13.5, fontWeight: 700, marginTop: 2 }}>
                        {item.customer_name || 'Pelanggan'} · <span style={{ fontWeight: 400, color: '#5c665f' }}>{item.masked_phone}</span>
                      </div>
                    </div>
                    <span className={`wa-order-badge status-${String(item.status || '').toLowerCase()}`}>
                      {COMPLAINT_STATUS_LABELS[item.status] || item.status}
                    </span>
                  </div>
                  <p style={{ margin: '8px 0', fontSize: 13, color: '#303a33', whiteSpace: 'pre-wrap' }}>{item.description}</p>
                  {item.branch_name && <div style={{ fontSize: 12, color: '#5c665f' }}>Cabang: {item.branch_name}</div>}
                  <div className="wa-tpl-card-actions" style={{ flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 8 }}>
                    {item.whatsapp_conversation_id ? (
                      <button type="button" className="wa-save-notes-btn" style={{ marginTop: 0, padding: '6px 12px', fontSize: 12 }} onClick={() => openChatFromOrder(item.whatsapp_conversation_id)}>
                        Buka Chat
                      </button>
                    ) : <span />}
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(item.allowedTransitions || []).map((nextStatus) => (
                        <button key={nextStatus} type="button" className={nextStatus === 'CLOSED' ? 'wa-btn-danger' : 'wa-btn-primary'} disabled={complaintBusyId === item.id} onClick={() => updateComplaintStatus(item.id, nextStatus)}>
                          {COMPLAINT_STATUS_LABELS[nextStatus] || nextStatus}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showTplModal && (
        <div className="wa-modal-backdrop" role="dialog" aria-modal="true" aria-label="Pengaturan Template">
          <div className="wa-modal">
            <div className="wa-modal-header">
              <h2>Pengaturan Template Pesan</h2>
              <button type="button" className="wa-modal-close" onClick={() => setShowTplModal(false)} aria-label="Tutup">
                <X size={18} />
              </button>
            </div>
            <div className="wa-modal-tabs">
              <button type="button" className={tplTab === 'quick' ? 'active' : ''} onClick={() => setTplTab('quick')}>
                Balasan Cepat Admin ({templates.length})
              </button>
              <button type="button" className={tplTab === 'bot' ? 'active' : ''} onClick={() => setTplTab('bot')}>
                Template Bot Otomatis ({botTemplates.length})
              </button>
              <button type="button" className={tplTab === 'branches' ? 'active' : ''} onClick={() => { setTplTab('branches'); loadBranches(); }}>
                Kelola Cabang ({branches.filter((branch) => branch.active).length})
              </button>
            </div>
            <div className="wa-modal-body">
              {tplNotice && <div className="wa-info-hint" style={{ color: '#0f6b36', fontWeight: 600 }}>{tplNotice}</div>}

              {tplTab === 'quick' ? (
                <>
                  <form className="wa-tpl-card" onSubmit={addQuickTemplate}>
                    <strong>Tambah Template Balasan Cepat Baru</strong>
                    <input
                      type="text"
                      value={newTplLabel}
                      onChange={(e) => setNewTplLabel(e.target.value)}
                      placeholder="Label singkat chip (opsional)"
                      maxLength={80}
                    />
                    <textarea
                      value={newTplContent}
                      onChange={(e) => setNewTplContent(e.target.value)}
                      placeholder="Isi pesan lengkap yang akan masuk ke kolom balas..."
                      maxLength={2000}
                      required
                    />
                    <div className="wa-tpl-card-actions">
                      <button type="submit" className="wa-btn-primary" disabled={tplBusy || !newTplContent.trim()}>
                        <Plus size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                        Tambah Template
                      </button>
                    </div>
                  </form>

                  {templates.map((tpl) => (
                    <div key={tpl.id} className="wa-tpl-card">
                      <input
                        type="text"
                        value={tpl.label}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTemplates((prev) => prev.map((t) => (t.id === tpl.id ? { ...t, label: val } : t)));
                        }}
                        maxLength={80}
                      />
                      <textarea
                        value={tpl.content}
                        onChange={(e) => {
                          const val = e.target.value;
                          setTemplates((prev) => prev.map((t) => (t.id === tpl.id ? { ...t, content: val } : t)));
                        }}
                        maxLength={2000}
                      />
                      <div className="wa-tpl-card-actions">
                        <button type="button" className="wa-btn-danger" disabled={tplBusy} onClick={() => deleteQuickTemplate(tpl.id)}>
                          <Trash2 size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                          Hapus
                        </button>
                        <button type="button" className="wa-btn-primary" disabled={tplBusy} onClick={() => updateQuickTemplate(tpl.id, tpl.label, tpl.content)}>
                          Simpan
                        </button>
                      </div>
                    </div>
                  ))}
                </>
              ) : tplTab === 'bot' ? (
                botTemplates.map((bt) => (
                  <div key={bt.key} className="wa-tpl-card">
                    <div className="wa-tpl-card-head">
                      <code>{bt.key}</code>
                    </div>
                    <textarea
                      value={bt.content}
                      onChange={(e) => {
                        const val = e.target.value;
                        setBotTemplates((prev) => prev.map((item) => (item.key === bt.key ? { ...item, content: val } : item)));
                      }}
                      maxLength={2000}
                    />
                    <div className="wa-tpl-card-actions">
                      <button type="button" className="wa-btn-danger" disabled={tplBusy} onClick={() => deleteBotTemplate(bt.key)}>
                        Hapus
                      </button>
                      <button type="button" className="wa-btn-primary" disabled={tplBusy} onClick={() => updateBotTemplate(bt.key, bt.content)}>
                        Simpan
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <>
                  <form className="wa-tpl-card" onSubmit={createBranch}>
                    <strong>Tambah cabang</strong>
                    <input value={newBranchName} onChange={(event) => setNewBranchName(event.target.value)} placeholder="Nama cabang" maxLength={100} required />
                    <input value={newBranchAddress} onChange={(event) => setNewBranchAddress(event.target.value)} placeholder="Alamat cabang (opsional)" maxLength={300} />
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <input type="checkbox" checked={newBranchOpen} onChange={(event) => setNewBranchOpen(event.target.checked)} />
                      Cabang sedang buka
                    </label>
                    <div className="wa-tpl-card-actions">
                      <button type="submit" className="wa-btn-primary" disabled={tplBusy || !newBranchName.trim()}>
                        <Plus size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} /> Tambah Cabang
                      </button>
                    </div>
                  </form>
                  {branches.map((branch) => (
                    <div key={branch.id} className="wa-tpl-card">
                      <div className="wa-tpl-card-head"><code>{branch.id}</code></div>
                      <input aria-label={`Nama ${branch.name}`} value={branch.name} onChange={(event) => setBranches((prev) => prev.map((item) => item.id === branch.id ? { ...item, name: event.target.value } : item))} maxLength={100} />
                      <input aria-label={`Alamat ${branch.name}`} value={branch.address || ''} onChange={(event) => setBranches((prev) => prev.map((item) => item.id === branch.id ? { ...item, address: event.target.value } : item))} placeholder="Alamat cabang" maxLength={300} />
                      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <input type="checkbox" checked={Boolean(branch.is_open)} onChange={(event) => setBranches((prev) => prev.map((item) => item.id === branch.id ? { ...item, is_open: event.target.checked ? 1 : 0 } : item))} />
                          Buka
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <input type="checkbox" checked={Boolean(branch.active)} onChange={(event) => setBranches((prev) => prev.map((item) => item.id === branch.id ? { ...item, active: event.target.checked ? 1 : 0 } : item))} />
                          Aktif
                        </label>
                      </div>
                      <div className="wa-tpl-card-actions">
                        <button type="button" className="wa-btn-danger" disabled={tplBusy} onClick={() => deleteBranch(branch)}>Hapus</button>
                        <button type="button" className="wa-btn-primary" disabled={tplBusy || !branch.name.trim()} onClick={() => updateBranch(branch, { name: branch.name.trim(), address: (branch.address || '').trim(), is_open: Boolean(branch.is_open), active: Boolean(branch.active) })}>Simpan</button>
                      </div>
                    </div>
                  ))}
                  {branches.length === 0 && <p className="wa-info-hint">Belum ada cabang.</p>}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
