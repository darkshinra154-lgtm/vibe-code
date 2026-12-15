'use strict';

/* ====== الحالة العامة ====== */
const state = {
  token: localStorage.getItem('cw_token') || '',
  me: null,
  chats: [],
  activeChatId: null,
  messages: {},        // chatId -> [messages]
  users: {},
  online: new Set(),
  typing: {},          // chatId -> Map(userId -> timeout)
  socket: null,
  replyTo: null,
  oldestLoaded: {},
  statusBg: '#075e54'
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

/* ====== أدوات مساعدة ====== */
function initials(name) {
  return (name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
}

function timeStr(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('ar', { hour: '2-digit', minute: '2-digit' });
}

function chatDate(ts) {
  const d = new Date(ts), now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today - that) / 86400000);
  if (diff === 0) return 'اليوم';
  if (diff === 1) return 'أمس';
  return d.toLocaleDateString('ar', { day: 'numeric', month: 'long', year: 'numeric' });
}

function fileSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / 1048576).toFixed(1) + ' MB';
}

function previewText(m) {
  if (!m) return '';
  if (m.deleted) return '🚫 تم حذف هذه الرسالة';
  switch (m.type) {
    case 'image': return '📷 صورة';
    case 'video': return '🎬 فيديو';
    case 'audio': return '🎙️ رسالة صوتية';
    case 'file': return '📄 ' + (m.media && m.media.name ? m.media.name : 'ملف');
    default: return m.content;
  }
}

function avatarHTML(user, cls) {
  const u = user || {};
  if (u.avatar) return `<img class="avatar ${cls}" src="${esc(u.avatar)}" alt="" />`;
  return `<div class="avatar ${cls}">${esc(initials(u.name))}</div>`;
}

function userById(id) { return state.users[id] || null; }

async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (state.token) headers['Authorization'] = 'Bearer ' + state.token;
  if (opts.json) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.json);
  }
  const res = await fetch('/api' + path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'حدث خطأ');
  return data;
}

function playNotif() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 880; g.gain.value = 0.08;
    o.start();
    o.frequency.setValueAtTime(660, ctx.currentTime + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    o.stop(ctx.currentTime + 0.25);
  } catch (e) { /* ignore */ }
}

/* ====== المصادقة ====== */
function showApp() {
  $('authScreen').classList.add('hidden');
  $('app').classList.remove('hidden');
  connectSocket();
  refreshChats();
  refreshStatusTray();
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await doAuth('/login', {
    username: $('loginUsername').value.trim(),
    password: $('loginPassword').value
  });
});

$('registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await doAuth('/register', {
    name: $('regName').value.trim(),
    username: $('regUsername').value.trim(),
    password: $('regPassword').value
  });
});

async function doAuth(path, body) {
  const err = $('authError');
  err.classList.add('hidden');
  try {
    const data = await api(path, { method: 'POST', json: body });
    state.token = data.token;
    state.me = data.user;
    localStorage.setItem('cw_token', data.token);
    showApp();
  } catch (ex) {
    err.textContent = ex.message;
    err.classList.remove('hidden');
  }
}

document.querySelectorAll('.tab').forEach((t) => {
  t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    t.classList.add('active');
    $('loginForm').classList.toggle('hidden', t.dataset.tab !== 'login');
    $('registerForm').classList.toggle('hidden', t.dataset.tab !== 'register');
    $('authError').classList.add('hidden');
  });
});

$('btnLogout').addEventListener('click', () => {
  localStorage.removeItem('cw_token');
  location.reload();
});

/* ====== Socket ====== */
function connectSocket() {
  state.socket = io({ auth: { token: state.token } });

  state.socket.on('connect', () => {
    if (state.activeChatId) joinChatRoom(state.activeChatId);
  });

  state.socket.on('message:new', (m) => onNewMessage(m));
  state.socket.on('message:status', (s) => onMessageStatus(s));
  state.socket.on('message:updated', (m) => {
    const list = state.messages[m.chatId];
    if (!list) return;
    const i = list.findIndex((x) => x.id === m.id);
    if (i >= 0) { list[i] = m; if (m.chatId === state.activeChatId) renderMessages(m.chatId); }
    refreshChats();
  });
  state.socket.on('typing', ({ chatId, userId, isTyping }) => {
    if (userId === state.me.id) return;
    state.typing[chatId] = state.typing[chatId] || new Map();
    const map = state.typing[chatId];
    clearTimeout(map.get(userId));
    if (isTyping) {
      map.set(userId, setTimeout(() => map.delete(userId), 4000));
    } else map.delete(userId);
    updateChatSub();
  });
  state.socket.on('presence', ({ userId, online }) => {
    if (online) state.online.add(userId);
    else state.online.delete(userId);
    updateChatSub();
    refreshChats();
  });
  state.socket.on('unread:clear', ({ chatId }) => {
    const chat = state.chats.find((c) => c.id === chatId);
    if (chat) { chat.unread = 0; renderChatList(); }
  });
  state.socket.on('lists:updated', () => { refreshChats(); });
}

function joinChatRoom(chatId) {
  state.socket.emit('chat:join', { chatId });
}

/* ====== المحادثات ====== */
async function refreshChats() {
  try {
    const data = await api('/chats');
    state.chats = data.chats;
    for (const c of state.chats) {
      if (c.otherUser) state.users[c.otherUser.id] = c.otherUser;
    }
    renderChatList();
    if (state.activeChatId) updateChatSub();
  } catch (e) { /* ignore */ }
}

function renderChatList() {
  const q = $('searchInput').value.trim().toLowerCase();
  const list = state.chats.filter((c) =>
    !q || (c.displayName || '').toLowerCase().includes(q)
  );
  const el = $('chatList');
  if (!list.length) {
    el.innerHTML = '<div class="empty-list">لا توجد محادثات بعد.<br />ابحث عن مستخدم لبدء الدردشة 💬</div>';
    return;
  }
  el.innerHTML = list.map((c) => {
    const online = c.type === 'dm' && c.otherUser && state.online.has(c.otherUser.id);
    const last = c.lastMessage;
    const prev = last
      ? (last.senderId === state.me.id ? '<span class="you">أنت: </span>' : (c.type === 'group' ? `<span class="you">${esc(last.senderName)}: </span>` : '')) + esc(previewText(last).slice(0, 60))
      : '<span style="opacity:.6">ابدأ المحادثة…</span>';
    return `
    <div class="chat-item ${c.id === state.activeChatId ? 'active' : ''}" data-chat="${c.id}">
      ${c.type === 'group'
        ? `<div class="avatar">👥</div>`
        : avatarHTML(c.otherUser, '')}
      <div class="mid">
        <div class="row1">
          <span class="chat-name">${esc(c.displayName)}${online ? '<span class="online-dot">●</span>' : ''}</span>
          <span class="time">${last ? timeStr(last.createdAt) : ''}</span>
        </div>
        <div class="row2">
          <span class="preview">${prev}</span>
          ${c.unread ? `<span class="badge">${c.unread}</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
  el.querySelectorAll('.chat-item').forEach((item) => {
    item.addEventListener('click', () => openChat(item.dataset.chat));
  });
}

async function openChat(chatId) {
  state.activeChatId = chatId;
  state.replyTo = null;
  $('replyBar').classList.add('hidden');
  $('emptyState').classList.add('hidden');
  $('chatView').classList.remove('hidden');
  $('chatMenu').classList.add('hidden');
  document.querySelector('.app').classList.add('mobile-chat');
  renderChatList();

  const chat = state.chats.find((c) => c.id === chatId);
  if (!chat) return;
  $('chatAvatar').outerHTML = cAvatarHTML(chat, 'chatAvatar');
  $('chatName').textContent = chat.displayName;
  updateChatSub();

  const data = await api(`/chats/${chatId}/messages?limit=50`);
  state.messages[chatId] = data.messages;
  state.oldestLoaded[chatId] = data.messages.length
    ? data.messages[0].createdAt : Date.now();
  renderMessages(chatId);
  joinChatRoom(chatId);
  state.socket.emit('message:read', { chatId });
  chat.unread = 0;
  renderChatList();
  if (window.innerWidth > 768) $('messageInput').focus();
}

function cAvatarHTML(chat, idAttr) {
  const idPart = idAttr ? ` id="${idAttr}"` : '';
  if (chat.type === 'group') return `<div class="avatar clickable"${idPart}>👥</div>`;
  const u = chat.otherUser || {};
  if (u.avatar) return `<img class="avatar clickable"${idPart} src="${esc(u.avatar)}" alt="" />`;
  return `<div class="avatar clickable"${idPart}>${esc(initials(u.name))}</div>`;
}

function updateChatSub() {
  const chat = state.chats.find((c) => c.id === state.activeChatId);
  if (!chat) return;
  const typingMap = state.typing[chat.id];
  if (typingMap && typingMap.size) {
    $('chatSub').textContent = 'يكتب الآن…';
  } else if (chat.type === 'group') {
    $('chatSub').textContent = chat.members.length + ' أعضاء';
  } else if (chat.otherUser) {
    $('chatSub').textContent = state.online.has(chat.otherUser.id)
      ? 'متصل الآن'
      : 'آخر ظهور ' + (chat.otherUser.lastSeen ? new Date(chat.otherUser.lastSeen).toLocaleString('ar') : 'غير معروف');
  }
}

/* ====== الرسائل ====== */
function renderMessages(chatId, appendOlder) {
  const box = $('messages');
  const list = state.messages[chatId] || [];
  const wasAtBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const keepScroll = box.scrollTop;

  let html = '';
  let lastDate = '';
  for (const m of list) {
    const dateLabel = chatDate(m.createdAt);
    if (dateLabel !== lastDate) {
      html += `<div class="date-sep"><span>${dateLabel}</span></div>`;
      lastDate = dateLabel;
    }
    html += messageHTML(m, chatId);
  }
  $('btnLoadMore').classList.toggle('hidden', list.length < 50);
  box.querySelectorAll('.msg, .date-sep').forEach((n) => n.remove());
  $('btnLoadMore').insertAdjacentHTML('afterend', html);

  if (appendOlder) box.scrollTop = keepScroll;
  else if (wasAtBottom || !appendOlder) box.scrollTop = box.scrollHeight;
}

function messageHTML(m, chatId) {
  const out = m.senderId === state.me.id;
  const cls = out ? 'out' : 'in';
  const chat = state.chats.find((c) => c.id === chatId);
  const showSender = !out && chat && chat.type === 'group';

  let body = '';
  if (m.deleted) {
    body = '<span class="deleted-msg">🚫 تم حذف هذه الرسالة</span>';
  } else {
    if (m.replyTo) {
      body += `<div class="quote"><span class="qname">${esc(m.replyTo.senderName)}</span>
        <span class="qtext">${esc(previewText(m.replyTo).slice(0, 80))}</span></div>`;
    }
    if (m.type === 'image') {
      body += `<img class="media" src="${esc(m.media.url)}" loading="lazy" data-lightbox />`;
    } else if (m.type === 'video') {
      body += `<video class="media" src="${esc(m.media.url)}" controls preload="metadata"></video>`;
    } else if (m.type === 'audio') {
      body += `<audio class="media" src="${esc(m.media.url)}" controls preload="metadata"></audio>`;
    } else if (m.type === 'file') {
      body += `<a class="file-chip" href="${esc(m.media.url)}" download="${esc(m.media.name || 'file')}">
        <span class="ficon">📄</span>
        <span><span class="fname">${esc(m.media.name || 'ملف')}</span><br />
        <span class="fsize">${fileSize(m.media.size || 0)}</span></span></a>`;
    }
    if (m.content && m.type === 'text') body += esc(m.content);
    else if (m.content && m.type !== 'text') body += `<div>${esc(m.content)}</div>`;
  }

  const ticks = out && !m.deleted ? tickHTML(m) : '';
  const replyBtn = m.deleted ? '' :
    `<div class="msg-actions"><button data-reply="${m.id}" title="رد">↩</button>${out ? `<button data-del="${m.id}" title="حذف">🗑</button>` : ''}</div>`;

  return `
  <div class="msg ${cls}" data-mid="${m.id}">
    <div class="bubble">
      ${showSender ? `<span class="sender">${esc(m.senderName)}</span>` : ''}
      ${body}
      <div class="meta">${timeStr(m.createdAt)} ${ticks}</div>
      ${replyBtn}
    </div>
  </div>`;
}

function tickHTML(m) {
  const read = (m.readBy || []).some((u) => u !== m.senderId);
  const delivered = (m.deliveredTo || []).some((u) => u !== m.senderId);
  if (read) return '<span class="tick read">✓✓</span>';
  if (delivered) return '<span class="tick">✓✓</span>';
  return '<span class="tick">✓</span>';
}

function onNewMessage(m) {
  state.users[m.senderId] = state.users[m.senderId] || { id: m.senderId, name: m.senderName };
  if (!state.messages[m.chatId]) state.messages[m.chatId] = [];
  const list = state.messages[m.chatId];
  if (!list.some((x) => x.id === m.id)) list.push(m);

  const chat = state.chats.find((c) => c.id === m.chatId);
  if (chat) {
    chat.lastMessage = m;
    if (m.senderId !== state.me.id) chat.unread = (chat.unread || 0) + (m.chatId === state.activeChatId ? 0 : 1);
  }
  renderChatList();

  if (m.chatId === state.activeChatId) {
    renderMessages(m.chatId);
    if (m.senderId !== state.me.id) {
      state.socket.emit('message:read', { chatId: m.chatId });
      playNotif();
    }
  } else if (m.senderId !== state.me.id) {
    playNotif();
    document.title = '(' + state.chats.reduce((a, c) => a + (c.unread || 0), 0) + ') ChatWave';
  }
}

function onMessageStatus(s) {
  const list = state.messages[s.chatId];
  if (!list) return;
  const m = list.find((x) => x.id === s.id);
  if (m) {
    m.deliveredTo = s.deliveredTo;
    m.readBy = s.readBy;
    if (s.chatId === state.activeChatId) renderMessages(s.chatId);
  }
  const chat = state.chats.find((c) => c.id === s.chatId);
  if (chat && chat.lastMessage && chat.lastMessage.id === s.id) {
    chat.lastMessage.deliveredTo = s.deliveredTo;
    chat.lastMessage.readBy = s.readBy;
  }
}

$('btnLoadMore').addEventListener('click', async () => {
  const chatId = state.activeChatId;
  const before = state.oldestLoaded[chatId];
  if (!before) return;
  const data = await api(`/chats/${chatId}/messages?limit=50&before=${before}`);
  if (data.messages.length) {
    state.messages[chatId] = [...data.messages, ...(state.messages[chatId] || [])];
    state.oldestLoaded[chatId] = data.messages[0].createdAt;
    renderMessages(chatId, true);
  } else {
    $('btnLoadMore').classList.add('hidden');
  }
});

/* إرسال */
$('btnSend').addEventListener('click', sendText);
$('messageInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendText(); }
});
$('messageInput').addEventListener('input', () => {
  autoGrow($('messageInput'));
  if (state.activeChatId && state.socket) {
    state.socket.emit('typing', { chatId: state.activeChatId, isTyping: true });
    clearTimeout(state._typingTimer);
    state._typingTimer = setTimeout(() => {
      if (state.activeChatId) state.socket.emit('typing', { chatId: state.activeChatId, isTyping: false });
    }, 2500);
  }
  updateSendButton();
});

function updateSendButton() {
  const has = $('messageInput').value.trim().length > 0;
  $('btnSend').classList.toggle('hidden', false);
  $('btnRecord').classList.toggle('hidden', has);
}

function autoGrow(t) {
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 120) + 'px';
}

function sendText() {
  const input = $('messageInput');
  const content = input.value.trim();
  if (!content || !state.activeChatId) return;
  sendMessage({ type: 'text', content });
  input.value = '';
  autoGrow(input);
  updateSendButton();
}

function sendMessage(payload) {
  const clientId = Math.random().toString(36).slice(2);
  state.socket.emit('message:send', {
    chatId: state.activeChatId,
    ...payload,
    replyTo: state.replyTo,
    clientId
  }, (ack) => {
    if (ack && ack.ok) {
      // الرسالة تصل عبر broadcast؛ لا حاجة لإضافته يدويًا
    }
  });
  state.replyTo = null;
  $('replyBar').classList.add('hidden');
}

/* الرد والحذف */
$('messages').addEventListener('click', (e) => {
  const replyBtn = e.target.closest('[data-reply]');
  const delBtn = e.target.closest('[data-del]');
  const img = e.target.closest('[data-lightbox]');
  if (replyBtn) {
    const list = state.messages[state.activeChatId] || [];
    const m = list.find((x) => x.id === replyBtn.dataset.reply);
    if (m) {
      state.replyTo = { id: m.id, senderName: m.senderName, content: previewText(m), type: m.type };
      $('replyName').textContent = m.senderName;
      $('replyText').textContent = previewText(m).slice(0, 80);
      $('replyBar').classList.remove('hidden');
      $('messageInput').focus();
    }
  } else if (delBtn) {
    if (confirm('حذف هذه الرسالة للجميع؟')) {
      state.socket.emit('message:delete', { id: delBtn.dataset.del });
    }
  } else if (img) {
    $('lightboxImg').src = img.src;
    $('lightbox').classList.remove('hidden');
  }
});

$('btnCancelReply').addEventListener('click', () => {
  state.replyTo = null;
  $('replyBar').classList.add('hidden');
});

$('lightbox').addEventListener('click', () => $('lightbox').classList.add('hidden'));

/* ====== المرفقات ====== */
$('btnAttach').addEventListener('click', (e) => {
  e.stopPropagation();
  $('attachMenu').classList.toggle('hidden');
});
document.addEventListener('click', () => {
  $('attachMenu').classList.add('hidden');
  $('chatMenu').classList.add('hidden');
});

document.querySelectorAll('[data-attach]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const kind = btn.dataset.attach;
    $('attachMenu').classList.add('hidden');
    if (kind === 'audio') { toggleRecording(); return; }
    $(kind === 'file' ? 'fileInput' : 'imageInput').click();
  });
});

$('imageInput').addEventListener('change', (e) => { uploadAndSend(e.target.files[0]); e.target.value = ''; });
$('fileInput').addEventListener('change', (e) => { uploadAndSend(e.target.files[0]); e.target.value = ''; });

async function uploadAndSend(file) {
  if (!file || !state.activeChatId) return;
  const fd = new FormData();
  fd.append('file', file);
  try {
    const data = await api('/upload', { method: 'POST', body: fd });
    const f = data.file;
    const type = f.mime.startsWith('image/') ? 'image'
      : f.mime.startsWith('video/') ? 'video'
      : f.mime.startsWith('audio/') ? 'audio' : 'file';
    sendMessage({ type, content: '', media: f });
  } catch (ex) {
    alert('فشل رفع الملف: ' + ex.message);
  }
}

/* ====== التسجيل الصوتي ====== */
let mediaRecorder = null, chunks = [], recTimer = null, recStart = 0;

async function toggleRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(stream);
    chunks = [];
    mediaRecorder.ondataavailable = (e) => chunks.push(e.data);
    mediaRecorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      const ext = (mediaRecorder.mimeType || '').includes('ogg') ? '.ogg' : '.webm';
      const file = new File([blob], 'voice' + ext, { type: blob.type });
      uploadAndSend(file);
    };
    mediaRecorder.start();
    recStart = Date.now();
    $('recordingBar').classList.remove('hidden');
    recTimer = setInterval(() => {
      const s = Math.floor((Date.now() - recStart) / 1000);
      $('recTime').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }, 500);
  } catch (e) {
    alert('تعذر الوصول إلى الميكروفون: ' + e.message);
  }
}

function stopRecording(send) {
  if (!mediaRecorder || mediaRecorder.state !== 'recording') return;
  if (!send) mediaRecorder.onstop = () => {};
  mediaRecorder.stop();
  clearInterval(recTimer);
  $('recordingBar').classList.add('hidden');
}

$('btnStopRecord').addEventListener('click', () => stopRecording(true));
$('btnCancelRecord').addEventListener('click', () => stopRecording(false));

/* ====== البحث والمحادثة الجديدة ====== */
$('searchInput').addEventListener('input', () => {
  const q = $('searchInput').value.trim();
  renderChatList();
  if (q.length >= 1) searchUsers(q);
  else $('searchResults').classList.add('hidden');
});

async function searchUsers(q) {
  try {
    const data = await api('/users?q=' + encodeURIComponent(q));
    const el = $('searchResults');
    if (!data.users.length) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    el.innerHTML = '<div class="status-tray-title">المستخدمون</div>' + data.users.map((u) => `
      <div class="user-item" data-user="${u.id}">
        ${avatarHTML(u, '')}
        <div style="flex:1"><div class="uname">${esc(u.name)}</div>
        <div class="uusername">@${esc(u.username)}</div></div>
      </div>`).join('');
    el.querySelectorAll('[data-user]').forEach((item) => {
      item.addEventListener('click', async () => {
        el.classList.add('hidden');
        $('searchInput').value = '';
        const res = await api('/chats', { method: 'POST', json: { type: 'dm', userId: item.dataset.user } });
        await refreshChats();
        openChat(res.chat.id);
      });
    });
  } catch (e) { /* ignore */ }
}

$('btnNewGroup').addEventListener('click', async () => {
  openModal('newGroupModal');
  await loadUsersInto($('groupUserList'), true);
});

$('btnCreateGroup').addEventListener('click', async () => {
  const name = $('groupNameInput').value.trim();
  const memberIds = [...$('groupUserList').querySelectorAll('input:checked')].map((i) => i.dataset.uid);
  if (!name) return alert('اكتب اسم المجموعة');
  try {
    const res = await api('/chats', { method: 'POST', json: { type: 'group', name, memberIds } });
    closeModal();
    $('groupNameInput').value = '';
    await refreshChats();
    openChat(res.chat.id);
  } catch (ex) { alert(ex.message); }
});

async function loadUsersInto(el, withCheckbox) {
  const data = await api('/users');
  el.innerHTML = data.users.map((u) => `
    <div class="user-item">
      ${withCheckbox ? `<input type="checkbox" data-uid="${u.id}" />` : ''}
      ${avatarHTML(u, '')}
      <div style="flex:1"><div class="uname">${esc(u.name)}</div>
      <div class="uusername">@${esc(u.username)}</div></div>
    </div>`).join('') || '<div class="empty-list">لا يوجد مستخدمون آخرون بعد</div>';
}

/* ====== قائمة المحادثة (خيارات) ====== */
$('btnChatMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  $('chatMenu').classList.toggle('hidden');
});

$('btnClearChat').addEventListener('click', async (e) => {
  e.stopPropagation();
  if (!confirm('مسح كل رسائل هذه المحادثة لديك؟')) return;
  await api('/chats/' + state.activeChatId, { method: 'DELETE' });
  closeModal();
  state.activeChatId = null;
  $('chatView').classList.add('hidden');
  $('emptyState').classList.remove('hidden');
  document.querySelector('.app').classList.remove('mobile-chat');
  refreshChats();
});

$('btnBack').addEventListener('click', () => {
  state.activeChatId = null;
  document.querySelector('.app').classList.remove('mobile-chat');
  $('chatView').classList.add('hidden');
  $('emptyState').classList.remove('hidden');
  document.title = 'ChatWave — محادثات فورية';
});

$('chatInfo').addEventListener('click', showChatInfo);
document.addEventListener('click', (e) => {
  if (e.target.closest('#myAvatar')) openProfile();
  else if (e.target.closest('#chatAvatar')) showChatInfo();
});

function openProfile() {
  $('profileName').value = state.me.name;
  $('profileAbout').value = state.me.about || '';
  $('profileAvatarPreview').outerHTML = avatarHTML(state.me, 'big profileAvatarPreview');
  openModal('profileModal');
}

async function showChatInfo() {
  const chat = state.chats.find((c) => c.id === state.activeChatId);
  if (!chat) return;
  $('infoTitle').textContent = chat.displayName;
  $('infoAvatar').outerHTML = cAvatarHTML(chat, 'infoAvatar');
  if (chat.type === 'dm' && chat.otherUser) {
    $('infoAbout').innerHTML = `@${esc(chat.otherUser.username)}<br />${esc(chat.otherUser.about || '')}`;
    $('infoMembers').innerHTML = '';
  } else {
    $('infoAbout').textContent = 'مجموعة · ' + chat.members.length + ' أعضاء';
    const data = await api('/users');
    const all = { ...state.users };
    data.users.forEach((u) => { all[u.id] = u; });
    all[state.me.id] = state.me;
    $('infoMembers').innerHTML = chat.members.map((mid) => {
      const u = all[mid] || { name: 'مستخدم' };
      const isAdmin = mid === chat.createdBy;
      return `<div class="member">${avatarHTML(u, '')}
        <span>${esc(u.name)} ${isAdmin ? '<span class="role">مشرف</span>' : ''}</span></div>`;
    }).join('');
  }
  openModal('infoModal');
}

/* ====== الملف الشخصي ====== */
$('btnChangeAvatar').addEventListener('click', () => $('avatarInput').click());
$('avatarInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const size = 200;
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      const scale = Math.max(size / img.width, size / img.height);
      ctx.drawImage(img, (size - img.width * scale) / 2, (size - img.height * scale) / 2,
        img.width * scale, img.height * scale);
      $('profileAvatarPreview').src = canvas.toDataURL('image/jpeg', 0.85);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
  e.target.value = '';
});

$('btnSaveProfile').addEventListener('click', async () => {
  try {
    const data = await api('/me', {
      method: 'PUT',
      json: {
        name: $('profileName').value.trim(),
        about: $('profileAbout').value.trim(),
        avatar: $('profileAvatarPreview').src.startsWith('data:') ? $('profileAvatarPreview').src : undefined
      }
    });
    state.me = data.user;
    $('myAvatar').outerHTML = avatarHTML(state.me, 'myAvatar clickable');
    closeModal();
  } catch (ex) { alert(ex.message); }
});

/* ====== الحالات (Stories) ====== */
$('btnStatus').addEventListener('click', () => openModal('newStatusModal'));

document.querySelectorAll('.color-dot').forEach((d) => {
  d.addEventListener('click', () => {
    document.querySelectorAll('.color-dot').forEach((x) => x.classList.remove('selected'));
    d.classList.add('selected');
    state.statusBg = d.dataset.color;
  });
});

$('btnStatusImage').addEventListener('click', () => $('statusImageInput').click());

$('btnPublishStatus').addEventListener('click', async () => {
  const text = $('statusText').value.trim();
  const file = $('statusImageInput').files[0];
  if (!text && !file) return alert('اكتب نصًا أو أضف صورة');
  try {
    const fd = new FormData();
    fd.append('text', text);
    fd.append('backgroundColor', state.statusBg);
    if (file) fd.append('file', file);
    await api('/statuses', { method: 'POST', body: fd });
    closeModal();
    $('statusText').value = '';
    $('statusImageInput').value = '';
    refreshStatusTray();
  } catch (ex) { alert(ex.message); }
});

async function refreshStatusTray() {
  try {
    const data = await api('/statuses');
    const tray = $('statusTray');
    const hasAny = data.mine.length || data.recent.length || data.viewed.length;
    if (!hasAny) { tray.innerHTML = ''; return; }
    tray.innerHTML = `
      <div class="status-tray-title">الحالات <button id="btnViewStatuses">عرض الكل</button></div>
      <div class="status-ring-row">
        ${data.mine.length ? ringHTML(state.me, data.mine.length, false, 'أنا') : ''}
        ${data.recent.slice(0, 10).map((s) => ringHTML(s.user, 1, false, s.user.name)).join('')}
        ${data.viewed.slice(0, 10).map((s) => ringHTML(s.user, 1, true, s.user.name)).join('')}
      </div>`;
    $('btnViewStatuses').addEventListener('click', () => showStatusViewer([...data.mine, ...data.recent, ...data.viewed], 'كل الحالات'));
    tray.querySelectorAll('[data-status-user]').forEach((r) => {
      r.addEventListener('click', () => {
        const uid = r.dataset.statusUser;
        const items = [...data.mine, ...data.recent, ...data.viewed].filter((s) => s.userId === uid);
        showStatusViewer(items, items[0].user.name);
      });
    });
  } catch (e) { /* ignore */ }
}

function ringHTML(user, count, viewed, label) {
  return `
  <div class="status-ring ${viewed ? 'viewed' : ''}" data-status-user="${user ? user.id : ''}">
    ${avatarHTML(user, '')}
    <span>${esc(label)}</span>
  </div>`;
}

async function showStatusViewer(items, title) {
  $('statusViewerName').textContent = title || 'الحالات';
  const viewer = $('statusViewer');
  viewer.innerHTML = '';
  for (const s of items) {
    if (s.userId !== state.me.id) {
      api(`/statuses/${s.id}/view`, { method: 'POST' }).catch(() => {});
    }
    const views = s.userId === state.me.id && (s.viewedBy || []).length
      ? `<div class="sviews">👁 ${s.viewedBy.length} مشاهدة</div>` : '';
    const div = document.createElement('div');
    div.className = 'status-item';
    div.style.background = s.backgroundColor || '#075e54';
    div.innerHTML = `
      ${s.media && s.media.mime && s.media.mime.startsWith('image/') ? `<img src="${esc(s.media.url)}" />` : ''}
      ${s.text ? `<div class="stext">${esc(s.text)}</div>` : ''}
      ${views}
      <div class="stime">${timeStr(s.createdAt)}</div>`;
    viewer.appendChild(div);
  }
  openModal('statusModal');
  refreshStatusTray();
}

/* ====== الوضع الليلي ====== */
$('btnDark').addEventListener('click', () => {
  document.body.classList.toggle('light');
  localStorage.setItem('cw_light', document.body.classList.contains('light') ? '1' : '');
});

/* ====== النوافذ ====== */
function openModal(id) {
  $('modalOverlay').classList.remove('hidden');
  document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
  $(id).classList.remove('hidden');
}
function closeModal() { $('modalOverlay').classList.add('hidden'); }
document.querySelectorAll('.modal-close').forEach((b) => b.addEventListener('click', closeModal));
$('modalOverlay').addEventListener('click', (e) => {
  if (e.target === $('modalOverlay')) closeModal();
});

/* ====== تشغيل ====== */
if (localStorage.getItem('cw_light')) document.body.classList.add('light');

(async function init() {
  if (!state.token) {
    $('authScreen').classList.remove('hidden');
    return;
  }
  try {
    const data = await api('/me');
    state.me = data.user;
    $('myAvatar').outerHTML = avatarHTML(state.me, 'myAvatar clickable');
    showApp();
  } catch (e) {
    localStorage.removeItem('cw_token');
    state.token = '';
    $('authScreen').classList.remove('hidden');
  }
})();
