'use strict';

const STATUS = { unsorted: 'Not sorted', building: 'Building', paused: 'Paused', live: 'Live', finished: 'Finished' };
const STAGE = { new: 'New', exploring: 'Exploring', ready: 'Ready to build', parked: 'Parked' };
const STEP = { todo: 'To do', doing: 'Doing', done: 'Done' };
const KIND = { personal: 'Personal', client: 'Client work', study: 'Study' };

let items = [];
let scan = { items: {}, found: [] };
const filter = { text: '', kind: '' };
const route = () => (location.hash.length > 2 ? location.hash : '#/projects');
let view = localStorage.getItem('view') || 'board';
const $ = (id) => document.getElementById(id);
const uid = () => crypto.randomUUID();

// ---------- small DOM helper ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') continue;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  if (props?.value != null) el.value = props.value; // after the options exist
  if (props?.checked) el.checked = true;
  return el;
}

// ---------- talking to the server ----------
async function call(method, url, body, extra) {
  const res = await fetch(`/api/${url}`, { method, headers: { 'X-Workshop': '1', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body), ...extra });
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || 'Something went wrong'), { status: res.status });
  return res.json();
}

const pending = new Map(); // item id -> { timer, busy, dirty }
function save(item, wait = 400) {
  const p = pending.get(item.id) || {};
  pending.set(item.id, p);
  p.dirty = true;
  clearTimeout(p.timer);
  p.timer = setTimeout(() => push(item, p), wait);
}
async function push(item, p) {
  if (p.busy) return; // it goes again when the current save finishes
  p.dirty = false;
  p.busy = call('PUT', `items/${item.id}`, item);
  try {
    Object.assign(item, await p.busy);
    if (offline) { offline = false; toast('Saved.'); }
