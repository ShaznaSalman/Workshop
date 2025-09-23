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
    p.busy = null;
    if (p.dirty) push(item, p); else pending.delete(item.id);
  } catch (err) {
    p.busy = null;
    if (err.status) {
      pending.delete(item.id);
      await load();
      toast(err.status === 409 ? 'This was changed in another window, so the latest version is shown. Check your last edit.' : `Not saved: ${err.message}`);
    } else {
      offline = true;
      toast('Not saved yet, because Workshop has stopped. Start it again with "Open Workshop" and keep this window open.', null, 0);
      save(item, 3000);
    }
  }
}
let offline = false;
addEventListener('pagehide', () => {
  for (const [id, p] of pending) {
    const item = items.find((i) => i.id === id);
    if (p.dirty && item) { clearTimeout(p.timer); call('PUT', `items/${id}`, item, { keepalive: true }).catch(() => {}); }
  }
});

async function load() {
  const state = await call('GET', 'state');
  clearTimeout(load.timer);
  if (state.scan.running) load.timer = setTimeout(refresh, 1500);
  if (pending.size) return; // never replace edits that are still being saved
  // Keep the current objects when nothing changed: the fields on screen point at them.
  if (shown !== null && JSON.stringify([items, scan]) === JSON.stringify([state.items, state.scan])) return;
  ({ items, scan } = state);
  render();
}
const refresh = () => load().catch(() => {});
addEventListener('focus', refresh);

function toast(text, undo, ms = 7000) {
  const t = $('toast');
  t.replaceChildren(h('span', null, text), ...(undo ? [h('button', { onclick: () => { t.className = ''; undo(); } }, 'Undo')] : []));
  t.className = 'show';
  clearTimeout(toast.timer);
  if (ms) toast.timer = setTimeout(() => { t.className = ''; }, ms);
}

// ---------- facts about items ----------
const projects = () => items.filter((i) => i.type === 'project');
const ideas = () => items.filter((i) => i.type === 'idea');
const openGaps = (i) => i.gaps.filter((g) => !g.closedAt).sort((a, b) => b.urgent - a.urgent);
const href = (i) => `#/item/${i.id}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
function touched(i) {
  const s = scan.items[i.id];
  return s ? Math.max(s.lastTouched || 0, ...s.repos.map((r) => Date.parse(r.lastCommit) || 0)) : 0;
}
function ago(ms) {
  if (!ms) return '';
  const day = (d) => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round((day(Date.now()) - day(ms)) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  const d = new Date(ms);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
// Problems found by checking the project's folder.
function health(i) {
  const s = scan.items[i.id];
  if (!s) return {};
  if (s.missing) return { missing: true };
  return {
    secrets: s.repos.flatMap((r) => r.secrets.map((f) => (r.name ? `${r.name}/${f}` : f).replaceAll('\\', '/'))),
    noBackup: !s.repos.length || s.repos.some((r) => !r.hasRemote),
    unsaved: s.repos.reduce((n, r) => n + r.changed, 0),
    unpushed: s.repos.reduce((n, r) => n + (r.hasRemote ? r.unpushed : 0), 0),
  };
}

function create(type, props) {
  const now = new Date().toISOString();
  const item = {
    id: uid(), type, name: '', status: type === 'idea' ? 'new' : 'building', kind: 'personal', rev: 0,
    concept: '', uses: '', stack: '', path: '', links: [], steps: [], gaps: [], notes: [], createdAt: now, updatedAt: now, ...props,
  };
  items.push(item);
  save(item, 0);
  return item;
}
async function remove(item) {
  const p = pending.get(item.id);
  clearTimeout(p?.timer);
  if (p) p.dirty = false;
  await p?.busy?.catch(() => {});
  try { await call('DELETE', `items/${item.id}`); } catch { return toast('Could not delete. Is Workshop still running?'); }
  pending.delete(item.id);
  items = items.filter((i) => i !== item);
  location.hash = item.type === 'idea' ? '#/ideas' : '#/projects';
  toast(`Deleted "${item.name}".`, () => { item.rev = 0; items.push(item); save(item, 0); location.hash = href(item); render(); });
}

// ---------- shared pieces ----------
const stepState = (s) => (s.done ? 'done' : s.doing ? 'doing' : 'todo');
const nextStep = (i) => i.steps.find((s) => s.doing && !s.done) || i.steps.find((s) => !s.done);
function strip(i) {
  if (!i.steps.length) return h('small', null, 'No tasks yet');
  const n = (k) => i.steps.filter((s) => stepState(s) === k);
  return h('div', null,
    h('div', { class: 'strip', 'aria-hidden': 'true' }, [...n('done'), ...n('doing'), ...n('todo')].map((s) => h('i', { class: stepState(s) }))),
    h('small', { class: 'num' }, `${n('done').length} of ${plural(i.steps.length, 'task')} done`));
}
// Colours go round in list order, so neighbouring projects differ.
const avatar = (i) => h('span', { class: `av a${items.indexOf(i) % 8}`, 'aria-hidden': 'true' }, ([...i.name.trim()][0] || '?').toUpperCase());

let dragging = null;
// move(id, column, beforeId) runs on drop. With ordered, cards can also be dropped between others.
function board(name, columns, list, { state, card, move, ordered, foot }) {
  return h('div', { class: `board ${name}`, 'data-scroll': name }, Object.entries(columns).map(([key, label]) => {
    const mine = list.filter((x) => state(x) === key);
    const clear = () => { lane.classList.remove('over'); lane.querySelector('.before')?.classList.remove('before'); };
    const lane = h('div', {
      class: `lane c-${key}`,
      ondragover: (e) => {
        if (dragging?.name !== name) return;
        e.preventDefault();
        clear();
        const target = ordered && e.target.closest('[data-id]');
        (target || lane).classList.add(target ? 'before' : 'over');
      },
      ondragleave: (e) => { if (!lane.contains(e.relatedTarget)) clear(); },
      ondrop: (e) => {
        if (dragging?.name !== name) return;
        e.preventDefault();
        const { id } = dragging;
        dragging = null;
        clear();
        move(id, key, ordered && e.target.closest('[data-id]')?.dataset.id);
      },
    },
    h('h2', null, h('span', { class: 'pill' }, label), h('span', { class: 'num' }, String(mine.length))),
    h('div', { class: 'cards', 'data-scroll': `${name}-${key}` }, mine.map((x) => {
      const el = card(x);
      el.draggable = true;
      el.dataset.id = x.id;
      el.addEventListener('dragstart', (e) => { dragging = { name, id: x.id }; e.dataTransfer.setData('text/plain', x.name || x.text); el.classList.add('lifted'); });
      el.addEventListener('dragend', () => { dragging = null; el.classList.remove('lifted'); });
      return el;
    })),
    foot?.(key));
    return lane;
  }));
}
function moveItem(id, status) {
  const i = items.find((x) => x.id === id);
  if (!i || i.status === status) return;
  i.status = status; save(i); render();
}
function itemCard(i) {
  const gaps = openGaps(i);
  return h('a', { class: 'card', href: href(i) },
    h('div', { class: 'who' }, i.type === 'project' && avatar(i), h('h3', null, i.name || 'Untitled')),
    (i.concept || i.uses) && h('p', null, i.concept || i.uses),
    i.steps.length > 0 && strip(i),
    h('div', { class: 'meta' }, h('span', { class: 'tag' }, KIND[i.kind]),
      gaps.length > 0 && h('span', { class: `tag gap${gaps[0].urgent ? ' hot' : ''}` }, plural(gaps.length, 'gap')),
      touched(i) > 0 && h('small', { title: 'Last worked on' }, ago(touched(i)))));
}
const select = (options, value, onchange, props) => h('select', { ...props, value, onchange: (e) => onchange(e.target.value) },
  Object.entries(options).map(([k, v]) => h('option', { value: k }, v)));

function capture() {
  const split = () => box.value.split('\n').map((s) => s.replace(/^\s*([-*•]|\d+[.)])\s+/, '').trim()).filter(Boolean);
  const label = () => { const n = split().length; btn.textContent = n > 1 ? `Add ${n} ideas` : 'Add idea'; };
  const box = h('textarea', {
    'data-key': 'capture', rows: 1, 'aria-label': 'New idea', placeholder: 'Write an idea, or paste a list with one idea per line',
    oninput: label, onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } },
  });
  const btn = h('button', { class: 'main' }, 'Add idea');
  const form = h('form', {
    class: 'capture', onsubmit: (e) => {
      e.preventDefault();
      const names = split();
      if (!names.length) return box.focus();
      names.forEach((name) => create('idea', { name }));
      box.value = '';
      render();
      toast(names.length > 1 ? `Added ${names.length} ideas.` : `Added "${names[0]}".`);
    },
  }, box, btn);
  return form;
}

const nameLinks = (list) => h('div', { class: 'names' }, list.map((i) => h('a', { href: href(i) }, i.name)));
function folderProblems() {
  const groups = [
    ['secrets', 'Private settings files saved in git', 'These .env or key files may hold real passwords. If the GitHub repo is public or shared, others can read them.'],
    ['noBackup', 'No copy on GitHub', 'All or part of the code exists only on this PC.'],
    ['missing', 'Folder not found', 'It may have been moved or renamed.'],
  ];
  return groups.map(([key, title, why]) => {
    const hit = projects().filter((i) => { const v = health(i)[key]; return Array.isArray(v) ? v.length : v; });
    return hit.length && h('li', null, h('h3', { class: 'gapc' }, `${title}: ${plural(hit.length, 'project')}`), h('p', { class: 'muted' }, why), nameLinks(hit));
  }).filter(Boolean);
}

// ---------- pages ----------
function home() {
  const now = projects().filter((i) => i.status === 'building').sort((a, b) => touched(b) - touched(a));
  const urgent = projects().flatMap((i) => openGaps(i).filter((g) => g.urgent).map((g) => h('li', null, h('h3', null, g.text), h('a', { href: href(i) }, i.name))));
  const attention = [...urgent, ...folderProblems()];
  return [
    h('div', { class: 'top' }, h('h1', null, 'Next up')),
    capture(),
    h('section', null, h('h2', null, 'Pick up where you left off'),
      now.length ? h('ul', { class: 'sheet' }, now.map((i) => {
        const next = nextStep(i);
        return h('li', null, h('a', { class: 'cont', href: href(i) },
          h('div', null, h('div', { class: 'who' }, avatar(i), h('h3', null, i.name)), h('p', { class: 'muted' }, next ? `Next: ${next.text}` : 'No next task written yet'),
            touched(i) > 0 && h('small', null, `Worked on ${ago(touched(i))}`)),
          strip(i)));
      })) : h('p', { class: 'muted' }, 'Nothing is marked as Building. Change a status on the Projects page.')),
    attention.length > 0 && h('section', null, h('h2', null, 'Needs attention'), h('ul', { class: 'sheet' }, attention)),
    scan.found.length > 0 && h('section', null, h('h2', null, 'Projects on this PC that aren’t listed yet'),
      h('ul', { class: 'sheet' }, scan.found.map((f) => h('li', { class: 'split' },
        h('div', null, h('h3', null, f.name), h('small', { class: 'muted' }, f.path)),
        h('div', { class: 'acts' },
          h('button', {
            onclick: () => {
              scan.found = scan.found.filter((x) => x !== f);
              location.hash = href(create('project', { name: f.name, path: f.path, status: 'unsorted' }));
            },
          }, 'Add'),
          h('button', {
            class: 'quiet', onclick: async () => {
              try { await call('POST', 'ignore', { path: f.path }); } catch { return toast('Could not save that. Is Workshop still running?'); }
              scan.found = scan.found.filter((x) => x !== f);
              render();
            },
          }, 'Ignore')))))),
  ];
}

function projectsPage() {
  const body = h('div', { class: 'scroller', 'data-scroll': 'projects-page' });
  const draw = () => {
    const q = filter.text.toLowerCase();
    const list = projects().filter((i) => (!filter.kind || i.kind === filter.kind)
      && [i.name, i.concept, i.uses, i.stack].join(' ').toLowerCase().includes(q));
    if (view === 'board') {
      list.sort((a, b) => touched(b) - touched(a) || a.name.localeCompare(b.name));
      return body.replaceChildren(board('projects', STATUS, list, {
        state: (i) => i.status, card: itemCard, move: moveItem,
        foot: (status) => h('button', { class: 'quiet', 'aria-label': `Add a project to ${STATUS[status]}`, onclick: () => { location.hash = href(create('project', { name: 'New project', status })); } }, '+ Add project'),
      }));
    }
    body.replaceChildren(...Object.entries(STATUS).map(([key, label]) => {
      const group = list.filter((i) => i.status === key).sort((a, b) => touched(b) - touched(a) || a.name.localeCompare(b.name));
      return group.length ? h('section', null, h('h2', null, `${label} (${group.length})`), h('ul', { class: 'sheet' }, group.map((i) => {
        const gaps = openGaps(i).length;
        return h('li', { class: 'prow' },
          h('div', null, h('div', { class: 'who' }, avatar(i), h('a', { class: 'name', href: href(i) }, i.name || 'Untitled')), h('p', null, i.concept || i.uses)),
          i.steps.length || key === 'building' ? strip(i) : h('span'),
          h('span', { class: 'gapcount gapc num' }, gaps ? plural(gaps, 'gap') : ''),
          h('small', { class: 'touched', title: 'Last worked on' }, ago(touched(i))),
          select(STATUS, i.status, (v) => { i.status = v; save(i); render(); }, { 'aria-label': `Status of ${i.name}` }));
      }))) : '';
    }).filter(Boolean));
    if (!list.length) body.replaceChildren(h('section', null, h('p', { class: 'muted' }, 'No projects match.')));
  };
  draw();
  return [
    h('div', { class: 'top' }, h('h1', null, 'Projects'),
      h('div', { class: 'filters' },
        h('div', { class: 'toggle', role: 'group', 'aria-label': 'View' }, [['board', 'Board'], ['list', 'List']].map(([k, label]) => h('button', {
          'aria-pressed': String(view === k), 'data-key': `view-${k}`, onclick: () => { view = k; localStorage.setItem('view', k); render(); },
        }, label))),
        h('input', { type: 'search', 'data-key': 'search', placeholder: 'Search projects', 'aria-label': 'Search projects', value: filter.text, oninput: (e) => { filter.text = e.target.value; draw(); } }),
        select({ '': 'All kinds', ...KIND }, filter.kind, (v) => { filter.kind = v; draw(); }, { 'aria-label': 'Kind' }),
        h('button', { class: 'main', onclick: () => { location.hash = href(create('project', { name: 'New project' })); } }, 'New project'))),
    body,
  ];
}

function ideasPage() {
  return [
    h('div', { class: 'top' }, h('h1', null, 'Ideas')),
    capture(),
    board('ideas', STAGE, ideas().sort((a, b) => b.createdAt.localeCompare(a.createdAt)), { state: (i) => i.status, card: itemCard, move: moveItem }),
  ];
}

function gapsPage() {
  const list = items.filter((i) => openGaps(i).length).sort((a, b) => openGaps(b)[0].urgent - openGaps(a)[0].urgent || openGaps(b).length - openGaps(a).length);
  const found = folderProblems();
  return [
    h('div', { class: 'top' }, h('h1', null, 'Gaps')),
    !list.length && h('p', { class: 'muted' }, 'No open gaps. Add them on a project or idea page.'),
    list.map((i) => h('section', null, h('h2', null, h('a', { href: href(i) }, i.name)), gapList(i))),
    found.length > 0 && h('section', null, h('h2', null, 'Found in your folders'), h('ul', { class: 'sheet' }, found)),
  ];
}

const field = (i, key, props) => h('textarea', { class: 'ghost', rows: 1, 'data-key': key, value: i[key], oninput: (e) => { i[key] = e.target.value; save(i); }, ...props });
const rowText = (i, row, label) => h('textarea', { class: 'ghost', rows: 1, 'aria-label': label, 'data-key': row.id, value: row.text, oninput: (e) => { row.text = e.target.value; save(i); } });
function adder(key, placeholder, onadd) {
  const box = h('input', { 'data-key': key, placeholder, 'aria-label': placeholder });
  return h('form', { class: 'add', onsubmit: (e) => { e.preventDefault(); const v = box.value.trim(); if (v) { box.value = ''; onadd(v); } else box.focus(); } }, box, h('button', null, 'Add'));
}
function drop(i, list, row) {
  const at = i[list].indexOf(row);
  i[list].splice(at, 1);
  save(i); render();
  toast('Removed.', () => {
    const live = items.find((x) => x.id === i.id);
    if (live) { live[list].splice(at, 0, row); save(live); render(); }
  });
}
function gapList(i) {
  return h('ul', { class: 'list' }, openGaps(i).map((g) => h('li', null,
    h('input', { type: 'checkbox', 'aria-label': `Close gap: ${g.text}`, 'data-key': `c${g.id}`, onchange: () => {
      g.closedAt = new Date().toISOString(); save(i); render();
      toast('Gap closed.', () => { const live = items.find((x) => x.id === i.id)?.gaps.find((x) => x.id === g.id); if (live) { live.closedAt = null; save(items.find((x) => x.id === i.id)); render(); } });
    } }),
    rowText(i, g, 'Gap'),
    h('button', { class: `quiet ${g.urgent ? 'urgent' : 'hid'}`, 'aria-pressed': String(!!g.urgent), 'data-key': `u${g.id}`, onclick: () => { g.urgent = !g.urgent; save(i); render(); } }, 'Urgent'),
    h('button', { class: 'quiet hid', 'aria-label': `Remove gap: ${g.text}`, onclick: () => drop(i, 'gaps', g) }, 'Remove'))));
}

let editing = null; // id of the task whose text is being edited
let drawing = false;
function taskText(i, s) {
  const open = () => {
    editing = s.id;
    const box = h('textarea', {
      rows: 1, 'aria-label': 'Task', 'data-key': s.id, value: s.text,
      oninput: (e) => { s.text = e.target.value; save(i); },
      onkeydown: (e) => { if (['Enter', 'Escape'].includes(e.key) && !e.isComposing) { e.preventDefault(); box.blur(); } },
      onblur: () => { if (drawing) return; editing = null; box.replaceWith(closed()); },
    });
    return box;
  };
  const closed = () => {
    const edit = () => { const box = open(); el.replaceWith(box); box.focus(); };
    const el = h('span', { class: 'text', role: 'button', tabindex: '0', title: 'Click to edit', onclick: edit, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); edit(); } } }, s.text || 'Untitled task');
    return el;
  };
  return editing === s.id ? open() : closed();
}
function taskBoard(i) {
  const move = (id, state, before) => {
    const s = i.steps.find((x) => x.id === id);
    if (!s || before === id) return;
    s.done = state === 'done';
    s.doing = state === 'doing';
    i.steps.splice(i.steps.indexOf(s), 1);
    const at = before ? i.steps.findIndex((x) => x.id === before) : -1;
    i.steps.splice(at < 0 ? i.steps.length : at, 0, s);
    save(i); render();
  };
  return board('tasks', STEP, i.steps, {
    state: stepState, move, ordered: true,
    card: (s) => h('div', { class: 'card' }, taskText(i, s), h('div', { class: 'meta' },
      select(STEP, stepState(s), (v) => { s.done = v === 'done'; s.doing = v === 'doing'; save(i); render(); }, { 'aria-label': `Status of task: ${s.text}`, 'data-key': `s${s.id}` }),
      h('button', { class: 'quiet', 'aria-label': `Remove task: ${s.text}`, onclick: () => drop(i, 'steps', s) }, 'Remove'))),
    foot: (key) => key === 'todo' && adder('addstep', 'Add a task', (text) => { i.steps.push({ id: uid(), text, done: false, doing: false }); save(i); render(); }),
  });
}

function folderFacts(i) {
  const s = scan.items[i.id];
  if (!i.path) return null;
  if (!s) return h('div', { class: 'fact muted' }, scan.running ? 'Checking the folder…' : 'Not checked yet');
  const p = health(i);
  if (p.missing) return h('div', { class: 'fact gapc' }, 'This folder wasn’t found.');
  const last = s.repos.filter((r) => r.lastCommit).sort((a, b) => Date.parse(b.lastCommit) - Date.parse(a.lastCommit))[0];
  return h('div', { class: 'fact' }, h('span', null, 'Folder check'), h('ul', null,
    touched(i) > 0 && h('li', null, `Last worked on ${ago(touched(i))}`),
    last && h('li', null, `Last commit ${ago(Date.parse(last.lastCommit))}: ${last.subject}`),
    p.unsaved > 0 && h('li', null, `${plural(p.unsaved, 'changed file')} not committed`),
    p.unpushed > 0 && h('li', null, `${plural(p.unpushed, 'commit')} not pushed`),
    p.noBackup && h('li', { class: 'gapc' }, !s.repos.length ? 'No git history and no copy on GitHub' : s.repos.some((r) => r.hasRemote) ? 'Not all of it is on GitHub' : 'No copy on GitHub'),
    p.secrets.length > 0 && h('li', { class: 'gapc' }, `Private settings files in git: ${p.secrets.join(', ')}`)));
}

function itemPage(id) {
  const i = items.find((x) => x.id === id);
  if (!i) return [h('h1', null, 'Not found'), h('p', null, 'This was deleted or moved. ', h('a', { href: '#/projects' }, 'See all projects'))];
  const idea = i.type === 'idea';
  const closed = i.gaps.filter((g) => g.closedAt);
  const set = (key, redraw) => (v) => { i[key] = v; save(i); if (redraw) render(); };
  const addLink = (v) => {
    let url;
    try { url = new URL(/^[a-z]+:/i.test(v) ? v : `https://${v}`); } catch { /* handled below */ }
    if (!url || !/^https?:$/.test(url.protocol)) return toast('That isn’t a web address.');
    i.links.push({ label: url.hostname.replace(/^www\./, ''), url: url.href });
    save(i); render();
  };
  const note = h('textarea', { rows: 2, 'data-key': 'note', placeholder: 'Write a note', 'aria-label': 'Write a note' });
  return [h('div', { class: 'page' },
    h('div', null,
      h('a', { href: idea ? '#/ideas' : '#/projects' }, idea ? 'All ideas' : 'All projects'),
      h('h1', null, field(i, 'name', { class: 'ghost title', 'aria-label': 'Name', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }, onchange: () => renderRail() })),
      h('section', null, h('h2', null, 'Concept'), field(i, 'concept', { 'aria-label': 'Concept', placeholder: 'What is it, in a sentence or two?' })),
      h('section', null, h('h2', null, 'Uses'), field(i, 'uses', { 'aria-label': 'Uses', placeholder: 'Who is it for, and what will they do with it?' })),
      h('section', null, h('h2', null, 'Tasks'), i.steps.length > 0 && strip(i), taskBoard(i)),
      h('section', null, h('h2', null, 'Gaps'), gapList(i),
        adder('addgap', 'Add a gap: something missing, weak or undecided', (text) => { i.gaps.push({ id: uid(), text, urgent: false, closedAt: null }); save(i); render(); }),
        closed.length > 0 && h('details', null, h('summary', null, `Closed gaps (${closed.length})`), h('ul', { class: 'list' }, closed.map((g) => h('li', { class: 'split' },
          h('span', null, g.text), h('button', { class: 'quiet', onclick: () => { g.closedAt = null; save(i); render(); } }, 'Reopen')))))),
      h('section', null, h('h2', null, 'Notes'), note,
        h('div', { class: 'add' }, h('button', { onclick: () => {
          const text = note.value.trim();
          if (!text) return note.focus();
          note.value = '';
          i.notes.unshift({ id: uid(), text, at: new Date().toISOString() });
          save(i); render();
        } }, 'Add note')),
        i.notes.map((n) => h('div', { class: 'note' }, h('div', { class: 'split' }, h('span', null, ago(Date.parse(n.at))), h('button', { class: 'quiet', onclick: () => drop(i, 'notes', n) }, 'Remove')), n.text)))),
    h('aside', null,
      idea && h('div', { class: 'fact' }, h('button', { class: 'main', onclick: () => { i.type = 'project'; i.status = 'building'; save(i); render(); toast(`"${i.name}" is now a project.`); } }, 'Start building')),
      h('label', null, h('span', null, idea ? 'Stage' : 'Status'), select(idea ? STAGE : STATUS, i.status, set('status', true), { 'data-key': 'status' })),
      h('label', null, h('span', null, 'Kind'), select(KIND, i.kind, set('kind'), { 'data-key': 'kind' })),
      h('label', null, h('span', null, 'Built with'), h('input', { 'data-key': 'stack', value: i.stack, oninput: (e) => set('stack')(e.target.value) })),
      h('label', null, h('span', null, 'Folder'), h('input', { 'data-key': 'path', value: i.path, placeholder: 'D:\\my-project', onchange: async (e) => {
        i.path = e.target.value.trim().replace(/^"|"$/g, '');
        delete scan.items[i.id];
        save(i, 0); render();
        setTimeout(() => call('POST', 'scan').then(refresh, () => {}), 600);
      } })),
      i.path && h('div', { class: 'fact acts' },
        h('button', { onclick: () => call('POST', `open/${i.id}`).catch((e) => toast(e.status ? e.message : 'Workshop has stopped. Start it again with "Open Workshop".')) }, 'Open folder'),
        h('a', { class: 'btn', href: encodeURI(`vscode://file/${i.path.replaceAll('\\', '/')}`) }, 'VS Code')),
      folderFacts(i),
      h('div', { class: 'fact' }, h('span', null, 'Links'), h('ul', null, i.links.map((l) => h('li', { class: 'split' },
        h('a', { href: l.url, target: '_blank', rel: 'noreferrer' }, l.label), h('button', { class: 'quiet', 'aria-label': `Remove link: ${l.label}`, onclick: () => drop(i, 'links', l) }, 'Remove')))),
        adder('addlink', 'Paste a web address', addLink)),
      h('button', { class: 'quiet', onclick: () => remove(i) }, idea ? 'Delete idea' : 'Delete project')))];
}

// ---------- appearance panel ----------
function drawPanel() {
  const panel = $('panel');
  const key = panel.contains(document.activeElement) && document.activeElement.dataset.key;
  const change = (c) => { setLook(c); drawPanel(); };
  const group = (title, ...kids) => h('div', { class: 'group', role: 'group', 'aria-label': title }, h('h3', null, title), kids);
  const pick = (k, options) => h('div', { class: 'toggle' }, Object.entries(options).map(([v, label]) => h('button', {
    'aria-pressed': String(look[k] === (k === 'size' ? Number(v) : v)), 'data-key': `${k}-${v}`, onclick: () => change({ [k]: k === 'size' ? Number(v) : v }),
  }, label)));
  const swatch = (k, value, label, colour) => {
    const b = h('button', { class: 'swatch', title: label, 'aria-label': label, 'aria-pressed': String(look[k] === value), 'data-key': `${k}-${value}`, onclick: () => change({ [k]: value }) });
    b.style.background = colour;
    return b;
  };
  const y = panel.scrollTop;
  panel.replaceChildren(
    h('div', { class: 'split' }, h('h2', null, 'Appearance'), h('button', { 'data-key': 'close', onclick: closePanel }, 'Close')),
    group('Mode', pick('mode', MODES)),
    group('Background', h('div', { class: 'swatches' }, Object.entries(THEMES).map(([k, [label, hue, strength]]) => swatch('theme', k, label, `oklch(0.55 ${0.02 * strength} ${hue})`)))),
    group('Buttons and links',
      h('div', { class: 'swatches' }, Object.entries(ACCENTS).map(([label, hue]) => swatch('accent', hue, label, `oklch(0.62 0.18 ${hue})`))),
      h('label', null, 'Any colour', h('input', { class: 'hues', type: 'range', min: 0, max: 360, value: look.accent, 'data-key': 'hue', oninput: (e) => setLook({ accent: Number(e.target.value) }), onchange: drawPanel }))),
    group('Column colours', Object.entries(COLUMNS).map(([k, standard]) => h('label', { class: 'split' }, STATUS[k],
      h('input', { type: 'color', value: look.columns[k] || standard, 'data-key': `col-${k}`, oninput: (e) => setLook({ columns: { ...look.columns, [k]: e.target.value } }) })))),
    group('Font', h('div', { class: 'fonts' }, Object.entries(FONTS).map(([k, [label, family]]) => {
      const b = h('button', { 'aria-pressed': String(look.font === k), 'data-key': `font-${k}`, onclick: () => change({ font: k }) }, label);
      b.style.fontFamily = `"${family}"`;
      return b;
    }))),
    group('Text size', pick('size', SIZES)),
    group('Cards', pick('cards', CARDS)),
    h('button', { 'data-key': 'reset', onclick: () => { const old = look; change(DEFAULT_LOOK); toast('Appearance reset.', () => { setLook(old); if (panel.open) drawPanel(); }); } }, 'Reset appearance'));
  panel.scrollTop = y;
  if (key) panel.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
function openPanel() {
  if ($('panel').open) return closePanel();
  drawPanel();
  $('panel').show();
}
function closePanel() { $('panel').close(); $('look').focus(); }
$('panel').addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); });

// ---------- drawing ----------
function renderRail() {
  const page = route();
  const link = (to, text, n) => h('a', { href: to, 'aria-current': page === to && 'page' }, text, n > 0 && h('span', { class: 'num' }, String(n)));
  const now = projects().filter((i) => i.status === 'building');
  $('rail').replaceChildren(
    h('div', { class: 'brand' }, 'Workshop'),
    link('#/projects', 'Projects', projects().length), link('#/ideas', 'Ideas', ideas().length), link('#/next', 'Next up'),
    link('#/gaps', 'Gaps', items.reduce((n, i) => n + openGaps(i).length, 0)),
    h('div', { class: 'now' }, now.length > 0 && h('h2', null, 'Building now'), now.map((i) => link(href(i), h('span', { class: 'who' }, avatar(i), i.name || 'Untitled')))),
    h('button', { id: 'look', onclick: openPanel }, 'Appearance'));
}
let shown = null;
function render() {
  const page = route();
  const main = $('main');
  const active = main.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.dataset.key;
  const caret = key && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  // Text typed but not added yet must survive a redraw.
  const drafts = page === shown ? [...main.querySelectorAll('[data-key=capture],[data-key=note],[data-key^=add]')].map((e) => [e.dataset.key, e.value]) : [];
  const scrolls = page === shown ? [...main.querySelectorAll('[data-scroll]')].map((e) => [e.dataset.scroll, e.scrollLeft, e.scrollTop]) : [];
  if (page !== shown) editing = null;
  const [, name, id] = page.split('/');
  const content = name === 'ideas' ? ideasPage() : name === 'gaps' ? gapsPage() : name === 'item' ? itemPage(id) : name === 'next' ? home() : projectsPage();
  const y = scrollY;
  drawing = true; // removing a focused field fires its blur event
  main.replaceChildren(...content.flat(9).filter(Boolean));
  drawing = false;
  main.className = ['ideas', 'projects'].includes(name) ? 'wide' : '';
  for (const [k, left, top] of scrolls) { const e = main.querySelector(`[data-scroll="${k}"]`); if (e) { e.scrollLeft = left; e.scrollTop = top; } }
  renderRail();
  const find = (k) => main.querySelector(`[data-key="${CSS.escape(k)}"]`);
  for (const [k, v] of drafts) if (v && find(k)) find(k).value = v;
  if (page !== shown) {
    scrollTo(0, 0);
    if (shown !== null) main.focus({ preventScroll: true });
  } else {
    scrollTo(0, y);
    const el = key && find(key);
    if (el) {
      el.focus({ preventScroll: true });
      if (caret && caret[0] != null) el.setSelectionRange(...caret);
    }
  }
  shown = page;
  document.title = `${main.querySelector('textarea.title')?.value || main.querySelector('h1')?.textContent} · Workshop`;
}
addEventListener('hashchange', render);
load().catch(() => $('main').replaceChildren(h('h1', null, 'Workshop isn’t running'), h('p', null, 'Double-click "Open Workshop" in D:\\workshop, then reload this window.')));
