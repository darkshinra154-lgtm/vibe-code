const jwt = require('jsonwebtoken');
const db = require('./db');

function signToken(user) {
  return jwt.sign({ sub: user.id }, db.getSecret(), { expiresIn: '30d' });
}

function verifyToken(token) {
  try {
    const payload = jwt.verify(token, db.getSecret());
    return db.findUser(payload.sub);
  } catch (e) {
    return null;
  }
}

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const user = token ? verifyToken(token) : null;
  if (!user) {
    return res.status(401).json({ error: 'غير مصرح، سجّل الدخول من جديد' });
  }
  req.user = user;
  next();
}

module.exports = { signToken, verifyToken, authRequired };
