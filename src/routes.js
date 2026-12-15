const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { signToken, authRequired } = require('./auth');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

const storage = multer.diskStorage({
  destination: UPLOAD_DIR,
  filename(req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase().slice(0, 10);
    cb(null, Date.now() + '-' + crypto.randomBytes(6).toString('hex') + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 }
});

function initRoutes(app) {
  app.post('/api/register', async (req, res) => {
    const { username, password, name } = req.body || {};
    const uname = String(username || '').trim().toLowerCase();
    const pname = String(name || '').trim();
    if (!/^[a-z0-9_.]{3,20}$/.test(uname)) {
      return res.status(400).json({ error: 'اسم المستخدم: 3-20 حرفًا إنجليزيًا/أرقام/_' });
    }
    if (String(password || '').length < 4) {
      return res.status(400).json({ error: 'كلمة المرور 4 أحرف على الأقل' });
    }
    if (db.findUserByUsername(uname)) {
      return res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل' });
    }
    const user = {
      id: db.id(),
      username: uname,
      name: pname || uname,
      about: 'متاح على ChatWave',
      avatar: '',
      passwordHash: await bcrypt.hash(String(password), 10),
      lastSeen: Date.now(),
      createdAt: Date.now()
    };
    db.data.users.push(user);
    db.saveNow();
    const systemChat = db.data.chats.find((c) => c.type === 'group' && c.isEveryone);
    if (systemChat) systemChat.members.push(user.id);
    db.saveNow();
    res.json({ token: signToken(user), user: db.publicUser(user) });
  });

  app.post('/api/login', async (req, res) => {
    const { username, password } = req.body || {};
    const user = db.findUserByUsername(username);
    if (!user || !(await bcrypt.compare(String(password || ''), user.passwordHash))) {
      return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
    }
    res.json({ token: signToken(user), user: db.publicUser(user) });
  });

  app.get('/api/me', authRequired, (req, res) => {
    res.json({ user: db.publicUser(req.user) });
  });

  app.put('/api/me', authRequired, (req, res) => {
    const { name, about, avatar } = req.body || {};
    if (typeof name === 'string' && name.trim()) req.user.name = name.trim().slice(0, 50);
    if (typeof about === 'string') req.user.about = about.slice(0, 139);
    if (typeof avatar === 'string' && avatar.length < 300000) req.user.avatar = avatar;
    db.save();
    res.json({ user: db.publicUser(req.user) });
  });

  app.get('/api/users', authRequired, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    let users = db.data.users.filter((u) => u.id !== req.user.id);
    if (q) {
      users = users.filter(
        (u) => u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q)
      );
    }
    res.json({ users: users.slice(0, 50).map(db.publicUser) });
  });

  app.get('/api/chats', authRequired, (req, res) => {
    const chats = db.data.chats
      .filter((c) => c.members.includes(req.user.id))
      .map((c) => {
        const last = db.data.messages
          .filter((m) => m.chatId === c.id)
          .sort((a, b) => b.createdAt - a.createdAt)[0];
        const other = db.chatOtherUser(c, req.user.id);
        return {
          ...db.chatForUser(c, req.user.id),
          displayName: db.chatDisplayName(c, req.user.id),
          otherUser: other ? db.publicUser(other) : null,
          lastMessage: last ? serializeMessage(last) : null,
          unread: db.unreadCount(c.id, req.user.id)
        };
      })
      .sort((a, b) => {
        const ta = a.lastMessage ? a.lastMessage.createdAt : a.createdAt;
        const tb = b.lastMessage ? b.lastMessage.createdAt : b.createdAt;
        return tb - ta;
      });
    res.json({ chats });
  });

  app.post('/api/chats', authRequired, (req, res) => {
    const { type, userId, name, memberIds } = req.body || {};
    if (type === 'dm') {
      const other = db.findUser(userId);
      if (!other) return res.status(404).json({ error: 'المستخدم غير موجود' });
      const existing = db.data.chats.find(
        (c) => c.type === 'dm' && c.members.length === 2 &&
          c.members.includes(req.user.id) && c.members.includes(other.id)
      );
      if (existing) return res.json({ chat: db.chatForUser(existing, req.user.id) });
      const chat = {
        id: db.id(),
        type: 'dm',
        members: [req.user.id, other.id],
        createdAt: Date.now()
      };
      db.data.chats.push(chat);
      db.save();
      return res.json({ chat: db.chatForUser(chat, req.user.id) });
    }
    if (type === 'group') {
      const gname = String(name || '').trim().slice(0, 50);
      if (!gname) return res.status(400).json({ error: 'اكتب اسم المجموعة' });
      const members = [...new Set([req.user.id, ...(Array.isArray(memberIds) ? memberIds : [])])]
        .filter((mid) => db.findUser(mid));
      const chat = {
        id: db.id(),
        type: 'group',
        name: gname,
        members,
        createdBy: req.user.id,
        createdAt: Date.now()
      };
      db.data.chats.push(chat);
      db.save();
      return res.json({ chat: db.chatForUser(chat, req.user.id) });
    }
    res.status(400).json({ error: 'نوع محادثة غير صالح' });
  });

  app.put('/api/chats/:id', authRequired, (req, res) => {
    const chat = db.findChat(req.params.id);
    if (!chat || !chat.members.includes(req.user.id)) {
      return res.status(404).json({ error: 'المحادثة غير موجودة' });
    }
    if (chat.type !== 'group') return res.status(400).json({ error: 'غير مسموح' });
    if (typeof req.body.name === 'string' && req.body.name.trim()) {
      chat.name = req.body.name.trim().slice(0, 50);
    }
    db.save();
    res.json({ chat: db.chatForUser(chat, req.user.id) });
  });

  app.delete('/api/chats/:id', authRequired, (req, res) => {
    const chat = db.findChat(req.params.id);
    if (!chat || !chat.members.includes(req.user.id)) {
      return res.status(404).json({ error: 'المحادثة غير موجودة' });
    }
    db.data.messages = db.data.messages.filter((m) => m.chatId !== chat.id);
    db.data.chats = db.data.chats.filter((c) => c.id !== chat.id);
    db.save();
    res.json({ ok: true });
  });

  app.get('/api/chats/:id/messages', authRequired, (req, res) => {
    const chat = db.findChat(req.params.id);
    if (!chat || !chat.members.includes(req.user.id)) {
      return res.status(404).json({ error: 'المحادثة غير موجودة' });
    }
    const before = Number(req.query.before) || Date.now() + 1;
    const limit = Math.min(Number(req.query.limit) || 50, 100);
    const messages = db.data.messages
      .filter((m) => m.chatId === chat.id && m.createdAt < before)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit)
      .reverse()
      .map(serializeMessage);
    res.json({ messages });
  });

  app.delete('/api/messages/:id', authRequired, (req, res) => {
    const msg = db.data.messages.find((m) => m.id === req.params.id);
    if (!msg) return res.status(404).json({ error: 'الرسالة غير موجودة' });
    if (msg.senderId !== req.user.id) return res.status(403).json({ error: 'يمكنك حذف رسائلك فقط' });
    msg.deleted = true;
    msg.content = '';
    msg.media = null;
    db.save();
    res.json({ ok: true, message: serializeMessage(msg) });
  });

  app.post('/api/upload', authRequired, upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'لم يتم إرسال أي ملف' });
    res.json({
      file: {
        url: '/uploads/' + req.file.filename,
        name: Buffer.from(req.file.originalname || 'file', 'latin1').toString('utf8'),
        size: req.file.size,
        mime: req.file.mimetype
      }
    });
  });

  app.get('/api/statuses', authRequired, (req, res) => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    db.data.statuses = db.data.statuses.filter((s) => s.createdAt > cutoff);
    const contacts = new Set(
      db.data.chats.filter((c) => c.members.includes(req.user.id)).flatMap((c) => c.members)
    );
    const mine = [];
    const recent = [];
    const viewed = [];
    for (const s of db.data.statuses) {
      if (s.userId !== req.user.id && !contacts.has(s.userId)) continue;
      const item = { ...s, user: db.publicUser(db.findUser(s.userId)) };
      if (s.userId === req.user.id) mine.push(item);
      else if ((s.viewedBy || []).includes(req.user.id)) viewed.push(item);
      else recent.push(item);
    }
    res.json({ mine, recent, viewed });
  });

  app.post('/api/statuses', authRequired, upload.single('file'), (req, res) => {
    const text = String(req.body.text || '').trim().slice(0, 200);
    if (!req.file && !text) return res.status(400).json({ error: 'اكتب نصًا أو أضف صورة' });
    const status = {
      id: db.id(),
      userId: req.user.id,
      text,
      media: req.file
        ? { url: '/uploads/' + req.file.filename, mime: req.file.mimetype }
        : null,
      backgroundColor: req.body.backgroundColor || '#075e54',
      createdAt: Date.now(),
      viewedBy: []
    };
    db.data.statuses.push(status);
    db.save();
    res.json({ ok: true });
  });

  app.post('/api/statuses/:id/view', authRequired, (req, res) => {
    const status = db.findStatus(req.params.id);
    if (status && status.userId !== req.user.id) {
      status.viewedBy = status.viewedBy || [];
      if (!status.viewedBy.includes(req.user.id)) {
        status.viewedBy.push(req.user.id);
        db.save();
      }
    }
    res.json({ ok: true });
  });

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'غير موجود' });
    }
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
  });
}

function serializeMessage(m) {
  const sender = db.findUser(m.senderId);
  return {
    id: m.id,
    chatId: m.chatId,
    senderId: m.senderId,
    senderName: sender ? sender.name : 'مستخدم محذوف',
    type: m.type,
    content: m.content,
    media: m.media || null,
    replyTo: m.replyTo || null,
    deleted: !!m.deleted,
    createdAt: m.createdAt,
    deliveredTo: m.deliveredTo || [],
    readBy: m.readBy || []
  };
}

module.exports = { initRoutes };
