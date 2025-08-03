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
