const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');
const SECRET_FILE = path.join(DATA_DIR, 'secret.key');

const data = {
  users: [],
  chats: [],
  messages: [],
  statuses: []
};

function load() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    for (const key of Object.keys(data)) {
      if (Array.isArray(parsed[key])) data[key] = parsed[key];
    }
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('DB load error:', e.message);
  }
}

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, DATA_FILE);
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 250);
}

function saveNow() {
  clearTimeout(saveTimer);
  persist();
}

function getSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  try {
    return fs.readFileSync(SECRET_FILE, 'utf8').trim();
  } catch (e) {
    const secret = crypto.randomBytes(48).toString('hex');
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(SECRET_FILE, secret);
    return secret;
  }
}

function id() {
  return crypto.randomUUID();
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    about: u.about || '',
    avatar: u.avatar || '',
    lastSeen: u.lastSeen || null
  };
}

function findUser(id) {
  return data.users.find((u) => u.id === id) || null;
}

function findUserByUsername(username) {
  const q = String(username || '').toLowerCase();
  return data.users.find((u) => u.username.toLowerCase() === q) || null;
}

function findChat(id) {
  return data.chats.find((c) => c.id === id) || null;
}

function chatForUser(chat, userId) {
  if (!chat) return null;
  return {
    id: chat.id,
    type: chat.type,
    name: chat.name || '',
    avatar: chat.avatar || '',
    members: chat.members,
    createdAt: chat.createdAt,
    createdBy: chat.createdBy || null
  };
}

function chatDisplayName(chat, userId) {
  if (chat.type === 'group') return chat.name || 'مجموعة';
  const otherId = chat.members.find((m) => m !== userId);
  const other = findUser(otherId);
  return other ? other.name : 'مستخدم محذوف';
}

function chatOtherUser(chat, userId) {
  if (chat.type !== 'dm') return null;
  const otherId = chat.members.find((m) => m !== userId);
  return findUser(otherId);
}

function unreadCount(chatId, userId) {
  return data.messages.filter(
    (m) => m.chatId === chatId && m.senderId !== userId && !(m.readBy || []).includes(userId)
  ).length;
}

function findStatus(id) {
  return data.statuses.find((s) => s.id === id) || null;
}

load();
process.on('exit', saveNow);
process.on('SIGINT', () => {
  saveNow();
  process.exit(0);
});
process.on('SIGTERM', () => {
  saveNow();
  process.exit(0);
});

module.exports = {
  data,
  save,
  saveNow,
  getSecret,
  id,
  publicUser,
  findUser,
  findUserByUsername,
  findChat,
  findStatus,
  chatForUser,
  chatDisplayName,
  chatOtherUser,
  unreadCount,
  DATA_DIR
};
