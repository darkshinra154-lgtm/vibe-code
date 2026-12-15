const { Server } = require('socket.io');
const db = require('./db');
const { verifyToken } = require('./auth');

const online = new Map();

function initSocket(server) {
  const io = new Server(server, {
    cors: { origin: true, credentials: true },
    maxHttpBufferSize: 1e7
  });

  io.use((socket, next) => {
    const user = verifyToken(socket.handshake.auth && socket.handshake.auth.token);
    if (!user) return next(new Error('unauthorized'));
    socket.data.userId = user.id;
    next();
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    addUserSocket(userId, socket.id);

    socket.emit('me', { userId });
    io.emit('presence', { userId, online: true });
    markUndeliveredFor(userId, socket);
    broadcastLists();

    socket.on('chat:join', ({ chatId } = {}) => {
      const chat = db.findChat(chatId);
      if (!chat || !chat.members.includes(userId)) return;
      socket.join('chat:' + chatId);
      markChatRead(chatId, userId, socket);
    });

    socket.on('chat:leave', ({ chatId } = {}) => {
      socket.leave('chat:' + chatId);
    });

    socket.on('message:send', (payload = {}, ack) => {
      const { chatId, type, content, media, clientId, replyTo } = payload;
      const chat = db.findChat(chatId);
      if (!chat || !chat.members.includes(userId)) return;
      const msgType = ['text', 'image', 'audio', 'video', 'file'].includes(type) ? type : 'text';
      const text = String(content || '').slice(0, 5000);
      if (msgType === 'text' && !text.trim()) return;
      const msg = {
        id: db.id(),
        chatId,
        senderId: userId,
        type: msgType,
        content: text,
        media: media && typeof media === 'object' ? media : null,
        replyTo: replyTo && typeof replyTo === 'object' ? replyTo : null,
        deleted: false,
        createdAt: Date.now(),
        deliveredTo: [userId],
        readBy: [userId]
      };
      db.data.messages.push(msg);
      for (const memberId of chat.members) {
        if (memberId !== userId && getUserSockets(memberId).length) {
          msg.deliveredTo = [...new Set([...(msg.deliveredTo || []), memberId])];
        }
      }
      db.save();
      const serialized = serializeMessage(msg);
      io.to('chat:' + chatId).emit('message:new', serialized);
      for (const memberId of chat.members) {
        if (memberId === userId) continue;
        for (const sid of getUserSockets(memberId)) {
          io.to(sid).emit('message:new', serialized);
        }
      }
      if ((msg.deliveredTo || []).length > 1) {
        io.to('chat:' + chatId).emit('message:status', {
          id: msg.id,
          chatId,
          deliveredTo: msg.deliveredTo,
          readBy: msg.readBy
        });
      }
      if (typeof ack === 'function') ack({ ok: true, id: msg.id, clientId });
      broadcastLists();
    });

    socket.on('message:read', ({ chatId } = {}) => {
      markChatRead(chatId, userId, socket);
    });

    socket.on('message:delete', ({ id } = {}) => {
      const msg = db.data.messages.find((m) => m.id === id);
      if (!msg || msg.senderId !== userId) return;
      msg.deleted = true;
      msg.content = '';
      msg.media = null;
      db.save();
      io.emit('message:updated', serializeMessage(msg));
      broadcastLists();
    });

    socket.on('typing', ({ chatId, isTyping } = {}) => {
      const chat = db.findChat(chatId);
      if (!chat || !chat.members.includes(userId)) return;
      socket.to('chat:' + chatId).emit('typing', { chatId, userId, isTyping: !!isTyping });
    });

    socket.on('disconnect', () => {
      removeUserSocket(userId, socket.id);
      if (!isOnline(userId)) {
        const user = db.findUser(userId);
        if (user) {
          user.lastSeen = Date.now();
          db.save();
        }
        io.emit('presence', { userId, online: false, lastSeen: Date.now() });
      }
    });
  });

  function getUserSockets(uid) {
    return online.get(uid) || [];
  }

  function addUserSocket(uid, sid) {
    const list = online.get(uid) || [];
    list.push(sid);
    online.set(uid, list);
  }

  function removeUserSocket(uid, sid) {
    const list = (online.get(uid) || []).filter((s) => s !== sid);
    if (list.length) online.set(uid, list);
    else online.delete(uid);
  }

  function isOnline(uid) {
    return online.has(uid);
  }

  function markUndeliveredFor(userId, socket) {
    let changed = false;
    for (const msg of db.data.messages) {
      const chat = db.findChat(msg.chatId);
      if (!chat || !chat.members.includes(userId)) continue;
      if (msg.senderId === userId) continue;
      if (!(msg.deliveredTo || []).includes(userId)) {
        msg.deliveredTo = [...(msg.deliveredTo || []), userId];
        changed = true;
        io.to('chat:' + msg.chatId).emit('message:status', {
          id: msg.id,
          chatId: msg.chatId,
          deliveredTo: msg.deliveredTo,
          readBy: msg.readBy
        });
      }
    }
    if (changed) db.save();
  }

  function markChatRead(chatId, userId, socket) {
    const chat = db.findChat(chatId);
    if (!chat || !chat.members.includes(userId)) return;
    let changed = false;
    for (const msg of db.data.messages) {
      if (msg.chatId !== chatId || msg.senderId === userId) continue;
      if (!(msg.readBy || []).includes(userId)) {
        msg.readBy = [...(msg.readBy || []), userId];
        if (!(msg.deliveredTo || []).includes(userId)) {
          msg.deliveredTo = [...(msg.deliveredTo || []), userId];
        }
        changed = true;
        io.to('chat:' + chatId).emit('message:status', {
          id: msg.id,
          chatId,
          deliveredTo: msg.deliveredTo,
          readBy: msg.readBy
        });
      }
    }
    if (changed) db.save();
    socket.emit('unread:clear', { chatId });
    broadcastLists();
  }

  function broadcastLists() {
    io.emit('lists:updated');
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
}

module.exports = { initSocket, online };
