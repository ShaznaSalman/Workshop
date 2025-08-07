// Starts Workshop if it isn't running, then opens it in its own window.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const URL_ = 'http://127.0.0.1:4747';

async function up() {
  try {
    const res = await fetch(`${URL_}/api/ping`, { signal: AbortSignal.timeout(800) });
    return (await res.json()).app === 'workshop';
  } catch { return false; }
}

(async () => {
  if (!(await up())) {
    fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
    const log = fs.openSync(path.join(__dirname, 'data', 'server.log'), 'w');
    spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref();
    let ready = false;
    for (let i = 0; i < 40 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 200));
      ready = await up();
    }
    if (!ready) {
      console.error('Workshop could not start. Details are in data\\server.log.');
      process.exit(1);
    }
  }
  if (process.argv.includes('--no-window')) return;
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].filter(Boolean)
    .map((p) => path.join(p, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find((p) => fs.existsSync(p));
  const [cmd, args] = edge ? [edge, [`--app=${URL_}`]] : ['explorer.exe', [URL_]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
})();
