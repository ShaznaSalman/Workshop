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
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { continue; }
    if (entries.some((e) => e.name === '.git')) repos.push(dir);
    for (const e of entries) {
      if (e.isDirectory()) {
        if (depth < 8 && !skip(e.name)) queue.push([path.join(dir, e.name), depth + 1]);
      } else if (e.isFile()) {
        seen++;
        try { newest = Math.max(newest, (await fsp.stat(path.join(dir, e.name))).mtimeMs); } catch { /* file vanished */ }
      }
    }
  }
  return { newest, repos };
}

async function checkRepo(dir, root) {
  const [log, status, remote, ahead, files] = await Promise.all([
    git(dir, 'log', '-1', '--format=%cI%x09%s'),
    git(dir, 'status', '--porcelain'),
    git(dir, 'for-each-ref', '--count=1', 'refs/remotes'), // empty when nothing was ever pushed
    git(dir, 'rev-list', '--count', 'HEAD', '--not', '--remotes'),
    git(dir, 'ls-files'),
  ]);
  const [date, subject] = log.split('\t');
  return {
    name: path.relative(root, dir),
    lastCommit: date || null,
    subject: subject || null,
    changed: status ? status.split('\n').length : 0,
    hasRemote: !!remote,
    unpushed: Number(ahead) || 0,
    secrets: files.split('\n').filter((f) => SECRET.test(f)),
  };
}

async function checkItem(root) {
  if (!fs.existsSync(root)) return { missing: true, repos: [] };
  const { newest, repos } = await walk(root);
  const checked = [];
  for (const r of repos) checked.push(await checkRepo(r, root));
  return { lastTouched: newest || null, repos: checked };
}

const norm = (p) => path.resolve(p).toLowerCase();
const inside = (child, parent) => child === parent || child.startsWith(parent + path.sep);

async function findNew(db) {
  const tracked = db.items.filter((i) => i.path).map((i) => norm(i.path));
  const ignored = db.ignored.map(norm);
  const found = [];
  for (const root of db.roots) {
    let entries;
    try { entries = await fsp.readdir(root, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isDirectory() || skip(e.name)) continue;
      const full = path.join(root, e.name);
      const key = norm(full);
      if (ignored.includes(key) || tracked.some((t) => inside(key, t) || inside(t, key))) continue;
      if (MARKERS.some((m) => fs.existsSync(path.join(full, m)))) found.push({ path: full, name: e.name });
    }
  }
  return found;
}

async function scanAll(db) {
  const queue = db.items.filter((i) => /^[a-z]:[\\/]/i.test(i.path));
  const items = {};
  const worker = async () => { for (let i; (i = queue.shift());) items[i.id] = await checkItem(i.path); };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { items, found: await findNew(db) };
}

module.exports = { scanAll };
