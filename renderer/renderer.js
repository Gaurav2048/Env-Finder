const api = window.envFinder;
const $ = (id) => document.getElementById(id);

let state = { roots: [], records: [], skip: [], lastScan: null };
let filter = 'real';
let query = '';
let sortBy = 'project';
let projectFilter = '';
let showAll = false;
const revealed = new Set(); // row ids revealed individually
let scanning = false;
let progress = null;
let rowIndex = []; // id -> token, rebuilt on every render

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function ago(ms) {
  if (!ms) return '—';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60); if (h < 48) return `${h}h ago`;
  const d = Math.round(h / 24); if (d < 60) return `${d}d ago`;
  return new Date(ms).toLocaleDateString();
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('on'), 1400);
}

// ---------- data ----------
function allTokens() {
  const out = [];
  for (const r of state.records) {
    const rel = r.projectRoot && r.path.startsWith(r.projectRoot) ? r.path.slice(r.projectRoot.length + 1) : r.name;
    for (const e of r.entries || []) {
      out.push({
        id: `${r.path}\u0000${e.key}\u0000${e.line}`,
        key: e.key, value: e.value, line: e.line,
        project: r.project, file: rel, path: r.path,
        template: r.template, missing: r.missing, mtime: r.mtime,
      });
    }
  }
  // How many different projects share the same non-empty value (e.g. one API key reused in 4 apps).
  const byValue = new Map();
  for (const t of out) {
    if (!t.value || t.value.length < 8 || t.template) continue;
    if (!byValue.has(t.value)) byValue.set(t.value, new Set());
    byValue.get(t.value).add(t.project);
  }
  for (const t of out) t.sharedIn = t.value && byValue.has(t.value) ? byValue.get(t.value).size : 0;
  return out;
}

function visibleTokens() {
  const q = query.trim().toLowerCase();
  const toks = allTokens().filter((t) => {
    if (filter === 'real' && (t.template || t.missing)) return false;
    if (filter === 'template' && !t.template) return false;
    if (filter === 'missing' && !t.missing) return false;
    if (projectFilter && t.project !== projectFilter) return false;
    if (!q) return true;
    return t.key.toLowerCase().includes(q) || t.value.toLowerCase().includes(q) ||
      t.project.toLowerCase().includes(q) || t.file.toLowerCase().includes(q);
  });
  const cmp = {
    project: (a, b) => a.project.localeCompare(b.project) || a.file.localeCompare(b.file) || a.line - b.line,
    key: (a, b) => a.key.localeCompare(b.key) || a.project.localeCompare(b.project),
    mtime: (a, b) => b.mtime - a.mtime || a.line - b.line,
  }[sortBy];
  return toks.sort(cmp);
}

async function refresh(next) {
  state = next || (await api.getState());
  renderRoots();
  renderProjects();
  renderStatus();
  renderRows();
  $('lock').innerHTML = state.encrypted
    ? '🔒 Vault encrypted with your OS keychain'
    : '<span class="warn">⚠ OS keychain unavailable — vault stored unencrypted</span>';
}

// ---------- render ----------
function renderRoots() {
  $('roots').innerHTML = state.roots
    .map((r) => `<div class="chip" title="${esc(r)}"><span>${esc(r.length > 36 ? '…' + r.slice(-35) : r)}</span><button data-root="${esc(r)}" title="Remove">×</button></div>`)
    .join('') || '<span class="muted">No folders — add one to scan</span>';
}

function renderProjects() {
  const names = [...new Set(state.records.map((r) => r.project))].sort((a, b) => a.localeCompare(b));
  if (projectFilter && !names.includes(projectFilter)) projectFilter = '';
  $('project').innerHTML = '<option value="">All projects</option>' +
    names.map((n) => `<option ${n === projectFilter ? 'selected' : ''} value="${esc(n)}">${esc(n)}</option>`).join('');
}

function renderStatus() {
  const btn = $('scanBtn');
  btn.textContent = scanning ? 'Stop' : 'Scan';
  btn.classList.toggle('stop', scanning);
  const el = $('status');
  if (scanning && progress) {
    el.innerHTML = `Scanning… <b>${progress.dirsScanned.toLocaleString()}</b> folders · <b>${progress.found}</b> env files · <span class="current">${esc(progress.current || '')}</span>`;
  } else if (scanning) {
    el.textContent = 'Starting scan…';
  } else if (state.lastScan) {
    const toks = allTokens();
    const projects = new Set(state.records.map((r) => r.project)).size;
    const s = state.lastScan;
    el.innerHTML = `<b>${toks.length}</b> tokens · <b>${projects}</b> projects · <b>${state.records.length}</b> env files — last scan ${ago(s.at)}, ${s.dirsScanned.toLocaleString()} folders in ${(s.durationMs / 1000).toFixed(1)}s${s.cancelled ? ' (stopped early)' : ''}`;
  } else {
    el.textContent = 'No scan yet. Pick the folders to search and press Scan.';
  }
}

function mask(v) {
  if (!v) return '<span class="muted">(empty)</span>';
  return '•'.repeat(Math.min(16, Math.max(8, v.length)));
}

function renderRows() {
  const toks = visibleTokens();
  rowIndex = toks;
  const body = $('rows');
  const empty = $('empty');
  if (!toks.length) {
    body.innerHTML = '';
    empty.hidden = false;
    empty.innerHTML = state.records.length
      ? '<b>No matching tokens</b>Try a different search, project or filter.'
      : `<b>Nothing recorded yet</b>Press Scan to collect every key and value from .env files in ${state.roots.length ? 'your folders' : 'a folder'}.`;
    return;
  }
  empty.hidden = true;

  let html = '';
  let lastGroup = null;
  toks.forEach((t, i) => {
    if (sortBy === 'project' && t.project !== lastGroup) {
      const n = toks.filter((x) => x.project === t.project).length;
      html += `<tr class="group"><td colspan="5">${esc(t.project)} <span class="muted">${n}</span></td></tr>`;
      lastGroup = t.project;
    }
    const show = showAll || revealed.has(t.id);
    const tags = [
      t.missing ? '<span class="tag missing">missing</span>' : '',
      t.template ? '<span class="tag template">template</span>' : '',
      t.sharedIn > 1 ? `<span class="tag shared" title="Same value used in ${t.sharedIn} projects">×${t.sharedIn}</span>` : '',
    ].join('');
    html += `<tr data-i="${i}">
      <td class="c-key"><span class="k">${esc(t.key)}</span></td>
      <td class="c-val"><span class="v ${show ? '' : 'masked'}" data-act="toggle">${show ? (t.value ? esc(t.value) : '<span class="muted">(empty)</span>') : mask(t.value)}</span>${tags}</td>
      <td class="c-proj">${esc(t.project)}</td>
      <td class="c-file" title="${esc(t.path)}:${t.line}">${esc(t.file)}<span class="muted">:${t.line}</span></td>
      <td class="c-act">
        <button class="icon" data-act="copy" title="Copy value">Copy</button>
        <button class="icon" data-act="copyPair" title="Copy KEY=value">K=V</button>
        <button class="icon" data-act="reveal" title="Show file in folder" ${t.missing ? 'disabled' : ''}>↗</button>
      </td>
    </tr>`;
  });
  body.innerHTML = html;
}

// ---------- events ----------
$('roots').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-root]');
  if (b) refresh(await api.removeRoot(b.dataset.root));
});
$('addRoot').addEventListener('click', async () => refresh(await api.addRoots()));

$('scanBtn').addEventListener('click', async () => {
  if (scanning) { api.cancelScan(); return; }
  scanning = true; progress = null; renderStatus();
  try {
    const next = await api.startScan();
    scanning = false;
    await refresh(next);
  } catch (err) {
    scanning = false; renderStatus();
    $('status').textContent = `Scan failed: ${err.message}`;
  }
});
api.onProgress((p) => { progress = p; renderStatus(); });
api.onStateChanged((s) => { if (!scanning) refresh(s); });

$('search').addEventListener('input', (e) => { query = e.target.value; renderRows(); });
$('project').addEventListener('change', (e) => { projectFilter = e.target.value; renderRows(); });
$('sort').addEventListener('change', (e) => { sortBy = e.target.value; renderRows(); });
$('showValues').addEventListener('change', (e) => { showAll = e.target.checked; revealed.clear(); renderRows(); });
$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-f]');
  if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll('#filters button').forEach((x) => x.classList.toggle('on', x === b));
  renderRows();
});

$('rows').addEventListener('click', async (e) => {
  const tr = e.target.closest('tr[data-i]');
  const actEl = e.target.closest('[data-act]');
  if (!tr || !actEl) return;
  const t = rowIndex[Number(tr.dataset.i)];
  switch (actEl.dataset.act) {
    case 'toggle':
      revealed.has(t.id) ? revealed.delete(t.id) : revealed.add(t.id);
      renderRows();
      break;
    case 'copy': await api.copy(t.value); toast(`Copied value of ${t.key}`); break;
    case 'copyPair': await api.copy(`${t.key}=${t.value}`); toast(`Copied ${t.key}=…`); break;
    case 'reveal': api.reveal(t.path); break;
  }
});

$('settingsBtn').addEventListener('click', () => { $('skipInput').value = state.skip.join('\n'); $('settings').showModal(); });
$('skipCancel').addEventListener('click', () => $('settings').close());
$('skipSave').addEventListener('click', async () => { state = await api.setSkip($('skipInput').value.split('\n')); $('settings').close(); });

$('exportCsv').addEventListener('click', async () => { if (await api.exportTokens('csv')) toast('Exported CSV'); });
$('exportJson').addEventListener('click', async () => { if (await api.exportTokens('json')) toast('Exported JSON'); });
$('clearMissingBtn').addEventListener('click', async () => refresh(await api.clearMissing()));
$('storeBtn').addEventListener('click', () => api.revealStore());

window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); }
});

refresh();
setInterval(() => { if (!scanning) renderStatus(); }, 30000);
