process.env.PORT = process.env.TEST_PORT || '3210';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-' + Date.now();

const http = require('http');
const crypto = require('crypto');

require('../server.js');

function req(method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request(
      {
        host: '127.0.0.1',
        port: Number(process.env.TEST_PORT || 3210),
        path,
        method,
        headers: {
          ...(data
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }
            : {}),
          ...headers
        }
      },
      (res) => {
        let out = '';
        res.on('data', (c) => (out += c));
        res.on('end', () => resolve({ status: res.statusCode, body: out }));
      }
    );
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}

function check(name, cond) {
  if (!cond) {
    console.error('FAIL:', name);
    process.exit(1);
  }
  console.log('PASS:', name);
}

async function main() {
  await new Promise((r) => setTimeout(r, 800));
  const suffix = crypto.randomBytes(4).toString('hex');

  const index = await req('GET', '/');
  check('index page served', index.status === 200);
  check('socket.io client served', (await req('GET', '/socket.io/socket.io.js')).status === 200);
  check('app.js served', (await req('GET', '/js/app.js')).status === 200);
  check('style.css served', (await req('GET', '/css/style.css')).status === 200);

  const reg1 = await req('POST', '/api/register', {
    username: 'alice_' + suffix,
    password: 'secret1',
    name: 'Alice Test'
  });
  check('register alice', reg1.status === 200);
  const alice = JSON.parse(reg1.body);
  check('register returns token', !!alice.token);

  check('duplicate username rejected',
    (await req('POST', '/api/register', { username: 'alice_' + suffix, password: 'xxxx1', name: 'x' })).status === 409);

  const reg2 = await req('POST', '/api/register', {
    username: 'bob_' + suffix,
    password: 'secret2',
    name: 'Bob Test'
  });
  const bob = JSON.parse(reg2.body);

  check('wrong password rejected',
    (await req('POST', '/api/login', { username: 'alice_' + suffix, password: 'nope' })).status === 401);
  check('login works',
    (await req('POST', '/api/login', { username: 'alice_' + suffix, password: 'secret1' })).status === 200);

  const auth = { Authorization: 'Bearer ' + alice.token };
  const authB = { Authorization: 'Bearer ' + bob.token };

  const found = JSON.parse((await req('GET', '/api/users?q=bob_' + suffix, null, auth)).body);
  check('user search finds bob', found.users.length === 1);

  const chat = JSON.parse((await req('POST', '/api/chats', { type: 'dm', userId: bob.user.id }, auth)).body);
  check('create dm chat', !!chat.chat.id);

  const group = JSON.parse((await req('POST', '/api/chats', {
    type: 'group', name: 'CI Group', memberIds: [bob.user.id]
  }, auth)).body);
  check('create group', group.chat.type === 'group');

  check('messages endpoint', Array.isArray(
    JSON.parse((await req('GET', `/api/chats/${chat.chat.id}/messages`, null, auth)).body).messages));

  check('statuses endpoint', (await req('GET', '/api/statuses', null, auth)).status === 200);
  check('unauthenticated blocked', (await req('GET', '/api/chats')).status === 401);

  const chatted = await new Promise((resolve) => {
    const { io } = require('socket.io-client');
    const sa = io('http://127.0.0.1:3210', { auth: { token: alice.token } });
    const sb = io('http://127.0.0.1:3210', { auth: { token: bob.token } });
    let received = null, statusSeen = null;
    sb.on('message:new', (m) => { received = m; });
    sa.on('message:status', (s) => { statusSeen = s; });
    sb.on('connect', () => sb.emit('chat:join', { chatId: chat.chat.id }));
    sa.on('connect', () => {
      sa.emit('chat:join', { chatId: chat.chat.id });
      sa.emit('message:send', { chatId: chat.chat.id, type: 'text', content: 'ci hello' }, () => {});
    });
    setTimeout(() => {
      sb.emit('message:read', { chatId: chat.chat.id });
      setTimeout(() => {
        sa.close(); sb.close();
        resolve({ received, statusSeen });
      }, 700);
    }, 1200);
  });
  check('socket delivery', chatted.received && chatted.received.content === 'ci hello');
  check('socket read receipt (blue ticks)', !!(chatted.statusSeen && chatted.statusSeen.readBy.length > 1));

  console.log('\nALL SMOKE TESTS PASSED');
  process.exit(0);
}

main().catch((e) => {
  console.error('FAIL:', e.message);
  process.exit(1);
});
