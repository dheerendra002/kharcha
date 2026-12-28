// Local-only preview server for the Kharcha web app.
// Serves ../web and the SMS copied from your phone (../private/sms.json). Binds to 127.0.0.1 only.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');
// DATA_DIR lets the README screenshots use made-up data (see preview/make-demo-data.js)
const PRIVATE = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'private');
const PORT = +(process.env.PORT || 5173);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(PRIVATE, file), 'utf8')); } catch { return fallback; }
}

function sampleSms() {
  const lines = fs.readFileSync(path.join(ROOT, 'prototype', 'samples.txt'), 'utf8').trim().split('\n');
  const now = Date.now();
  return lines.map((l, i) => {
    const [sender, body] = l.split('|');
    return { id: i + 1, address: 'AX-' + sender + '-S', date: now - i * 36e5 * 7, body };
  });
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const since = +(url.searchParams.get('since') || 0);
  if (url.pathname === '/api/sms') {
    const all = readJson('sms.json', null) || sampleSms();
    return send(res, 200, 'application/json', JSON.stringify(all.filter((s) => s.date > since)));
  }
  if (url.pathname === '/api/contacts') {
    return send(res, 200, 'application/json', JSON.stringify(readJson('contacts.json', null)));
  }
  if (url.pathname === '/api/notifications') {
    return send(res, 200, 'application/json', JSON.stringify(readJson('notifications.json', []).filter((n) => n.time > since)));
  }
  const file = path.normalize(path.join(WEB, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(WEB + path.sep)) return send(res, 403, 'text/plain', 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'text/plain', 'Not found');
    send(res, 200, TYPES[path.extname(file)] || 'application/octet-stream', data);
  });
}).listen(PORT, '127.0.0.1', () => {
  const hasReal = fs.existsSync(path.join(PRIVATE, 'sms.json'));
  console.log(`Kharcha preview: http://localhost:${PORT}  (${hasReal ? 'SMS from ' + path.relative(ROOT, PRIVATE) + '/sms.json' : 'sample SMS'})`);
});

function send(res, code, type, body) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
