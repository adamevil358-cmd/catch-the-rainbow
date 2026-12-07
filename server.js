'use strict';
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { Server } = require('socket.io');
const config = require('./src/config');
const db = require('./src/db');
const { createChat } = require('./src/chat');
const createRoutes = require('./src/routes');
const createAdmin = require('./src/admin');
const { randomToken, parseCookies, isToken, sameOrigin } = require('./src/security');

config.check();

const app = express();
const server = http.createServer(app);
let allowSocket = () => {};
const io = new Server(server, { maxHttpBufferSize: 16 * 1024, allowRequest: (req, done) => allowSocket(req, done) });
const chat = createChat(io);
allowSocket = chat.allowRequest;

app.disable('x-powered-by');
app.set('trust proxy', 1);

const b2Sources = config.useB2
  ? (() => { const u = new URL(config.b2.endpoint); return ` https://${u.host} https://${config.b2.bucket}.${u.host}`; })()
  : '';

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': `default-src 'self'; img-src 'self' data:${b2Sources}; media-src 'self'${b2Sources}; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
  });
  if (config.isProd) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

app.get('/healthz', (req, res) => res.send('ok'));
app.get('/vendor/chart.js', (req, res) =>
  res.sendFile(path.join(path.dirname(require.resolve('chart.js')), 'chart.umd.js')));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

// Give each browser a private random ID. JavaScript cannot read it.
app.use((req, res, next) => {
  const token = parseCookies(req.headers.cookie).ctr_pid;
  if (isToken(token)) req.participantToken = token;
  else if (req.method === 'GET' && (req.path === '/' || req.path.startsWith('/r/'))) {
    req.participantToken = randomToken();
    res.cookie('ctr_pid', req.participantToken,
      { httpOnly: true, secure: config.isProd, sameSite: 'lax', path: '/', maxAge: 365 * 24 * 60 * 60 * 1000 });
  }
  next();
});

// Block requests that change data if they come from another website.
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (sameOrigin(req.headers.origin, req.headers.host, config.appUrl)) return next();
  res.status(403).json({ error: 'Request blocked.' });
});

app.use(express.json({ limit: '10kb' }));
app.use('/api/admin', createAdmin(chat));
app.use(createRoutes(chat));

const page = (name) => path.join(__dirname, 'public', name);
app.get('/', (req, res) => res.sendFile(page('index.html')));
app.get('/admin', (req, res) => res.sendFile(page('admin.html')));
app.get('/r/:slug', async (req, res, next) => {
  try {
    if (await chat.findRoom(req.params.slug)) return res.sendFile(page('room.html'));
    res.status(404).sendFile(page('404.html'));
  } catch (e) { next(e); }
});
app.use((req, res) => res.status(404).sendFile(page('404.html')));

app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'That file is too large.' });
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  if (res.headersSent) return next(err);
  res.status(status).json({ error: 'Something went wrong. Please try again.' });
});

db.migrate()
  .then(() => chat.recover())
  .then(() => server.listen(config.port, () => console.log(`Catch the Rainbow is running on port ${config.port}`)))
  .catch((e) => { console.error('Startup failed:', e.message); process.exit(1); });

process.on('SIGTERM', () => { io.close(); db.pool.end().finally(() => process.exit(0)); });
