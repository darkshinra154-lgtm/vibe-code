const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const db = require('./src/db');
const { initRoutes } = require('./src/routes');
const { initSocket } = require('./src/socket');

fs.mkdirSync(path.join(__dirname, 'uploads'), { recursive: true });

const app = express();
const server = http.createServer(app);

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { maxAge: '7d' }));

initRoutes(app);
initSocket(server);

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log('═══════════════════════════════════════');
  console.log('  ChatWave — تطبيق محادثة بأسلوب واتساب');
  console.log(`  يعمل الآن على: http://localhost:${PORT}`);
  console.log('═══════════════════════════════════════');
});
