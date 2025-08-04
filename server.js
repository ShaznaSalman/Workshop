// Workshop: a local app for tracking ideas and projects. No dependencies.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { scanAll } = require('./scan');

const PORT = Number(process.env.WORKSHOP_PORT) || 4747;
const DATA = process.env.WORKSHOP_DATA || path.join(__dirname, 'data');
const FILE = path.join(DATA, 'workshop.json');
const BACKUPS = path.join(DATA, 'backups');
const PUBLIC = path.join(__dirname, 'public');
const KEEP_BACKUPS = 60;
const SCAN_EVERY_MS = 10 * 60 * 1000;

fs.mkdirSync(BACKUPS, { recursive: true });

// ---------- storage ----------
function load() {
  if (!fs.existsSync(FILE)) {
    // seed.js is personal and optional; without it the app starts empty.
    return fs.existsSync(path.join(__dirname, 'seed.js')) ? require('./seed')() : { version: 1, roots: [], ignored: [], items: [] };
  }
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (err) {
    // Never overwrite a damaged file: set it aside and use the newest good backup.
    fs.renameSync(FILE, `${FILE}.damaged-${Date.now()}`);
    for (const name of fs.readdirSync(BACKUPS).sort().reverse()) {
      try { return JSON.parse(fs.readFileSync(path.join(BACKUPS, name), 'utf8')); } catch { /* try the next */ }
    }
    throw err;
  }
}

function writeAtomic(file, text) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try { return fs.renameSync(tmp, file); } catch (err) {
      if (i >= 20) throw err; // antivirus can hold the file for a moment on Windows
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
}

function save() {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const backup = path.join(BACKUPS, `${day}.json`);
  if (fs.existsSync(FILE) && !fs.existsSync(backup)) {
    fs.copyFileSync(FILE, backup); // how things stood before today's first change
    for (const old of fs.readdirSync(BACKUPS).sort().slice(0, -KEEP_BACKUPS)) fs.unlinkSync(path.join(BACKUPS, old));
  }
  writeAtomic(FILE, JSON.stringify(db, null, 2));
}

let db = load();
if (!fs.existsSync(FILE)) save();

// ---------- folder checks ----------
let scan = { at: 0, running: false, items: {}, found: [] };
async function runScan() {
  if (scan.running) return;
  scan.running = true;
  try {
    scan = { ...(await scanAll(db)), at: Date.now(), running: false };
  } catch (err) {
    console.error('Scan failed:', err);
    scan.running = false;
    scan.at = Date.now();
  }
}

// ---------- http ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
};

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 5e6) throw httpError(413, 'Too large');
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw httpError(400, 'Not valid JSON'); }
}

async function api(req, res, url) {
  const [, , resource, id] = url.pathname.split('/');

  if (req.method === 'GET' && resource === 'ping') return send(res, 200, { app: 'workshop' });
  if (req.method === 'GET' && resource === 'state') {
    if (Date.now() - scan.at > SCAN_EVERY_MS) runScan();
    return send(res, 200, { items: db.items, scan });
  }

  // Other websites can't set this header, so they can't change anything here.
  if (req.headers['x-workshop'] !== '1') throw httpError(403, 'Not allowed');

  if (req.method === 'PUT' && resource === 'items' && id) {
    const item = await readBody(req);
    if (item?.id !== id || typeof item.name !== 'string') throw httpError(400, 'Bad item');
    const at = db.items.findIndex((x) => x.id === id);
    const current = at >= 0 ? db.items[at].rev : 0;
    if (item.rev !== current) throw httpError(409, 'Changed in another window');
    item.rev = current + 1;
    item.updatedAt = new Date().toISOString();
    if (at >= 0) db.items[at] = item; else db.items.push(item);
    save();
    return send(res, 200, { rev: item.rev, updatedAt: item.updatedAt });
  }
  if (req.method === 'DELETE' && resource === 'items' && id) {
    db.items = db.items.filter((x) => x.id !== id);
    save();
    return send(res, 200, {});
  }
  if (req.method === 'POST' && resource === 'scan') { runScan(); return send(res, 200, {}); }
  if (req.method === 'POST' && resource === 'ignore') {
    const { path: p } = await readBody(req);
    if (typeof p !== 'string') throw httpError(400, 'Bad path');
    db.ignored = [...new Set([...db.ignored, p])];
    scan.found = scan.found.filter((f) => f.path !== p);
    save();
    return send(res, 200, {});
  }
  if (req.method === 'POST' && resource === 'open' && id) {
    const dir = db.items.find((x) => x.id === id)?.path;
    // Only a real folder on this PC: never a program, and never a network address.
    if (!dir || !/^[a-z]:[\\/]/i.test(dir) || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw httpError(404, 'Folder not found');
    spawn('explorer.exe', [path.normalize(dir)], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return send(res, 200, {});
  }
  throw httpError(404, 'Not found');
}

const server = http.createServer(async (req, res) => {
  try {
    if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(req.headers.host)) throw httpError(403, 'Not allowed');
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.basename(url.pathname));
    if (!TYPES[path.extname(file)] || !fs.existsSync(file)) throw httpError(404, 'Not found');
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(file)],
      'Cache-Control': 'no-cache',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
    });
    res.end(fs.readFileSync(file));
  } catch (err) {
    if (!err.status) console.error(err);
    send(res, err.status || 500, { error: err.message });
  }
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use.` : err);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Workshop is running at http://127.0.0.1:${PORT}`);
  runScan();
});
