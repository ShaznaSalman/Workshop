// Read-only checks of project folders: last activity, git state, and projects not tracked yet.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');

const SKIP = new Set(['node_modules', 'build', 'dist', 'venv', 'env', '__pycache__', 'pods', 'target', 'logs', 'tmp', 'backups', 'coverage', 'site-packages', 'ephemeral']);
const skip = (name) => name.startsWith('.') || name.startsWith('$') || SKIP.has(name.toLowerCase());
const MARKERS = ['package.json', 'pubspec.yaml', '.git', 'requirements.txt', 'pom.xml', 'index.html'];
const SECRET = /(^|\/)(\.env(?![^/]*(example|sample|template))[^/]*|service-?account[^/]*\.json|[^/]*\.(pem|jks|keystore)|id_rsa)$/i;
const MAX_FILES = 8000;

function git(dir, ...args) {
  const safe = ['-c', 'safe.directory=*', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '--no-optional-locks'];
  return new Promise((resolve) => {
    execFile('git', [...safe, '-C', dir, ...args], { timeout: 30000, maxBuffer: 3e7, windowsHide: true }, (err, out) => resolve(err ? '' : out.trim()));
  });
}

async function walk(root) {
  let newest = 0;
  let seen = 0;
  const repos = [];
  const queue = [[root, 0]];
  while (queue.length && seen < MAX_FILES) {
    const [dir, depth] = queue.shift();
