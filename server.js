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
