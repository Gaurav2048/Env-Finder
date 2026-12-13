// Walks folders looking for .env files. No Electron dependency, so it can be tested with plain Node.
const fs = require('fs/promises');
const path = require('path');

const DEFAULT_SKIP = [
  'node_modules', '.git', '.hg', '.svn', '.cache', '.npm', '.yarn', '.pnpm-store',
  '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.turbo', '.gradle', '.m2',
  '.cargo', '.rustup', 'Pods', 'DerivedData', '.Trash', 'Library', 'AppData',
  '$RECYCLE.BIN', 'System Volume Information', 'proc', 'sys', 'dev',
];

const CONCURRENCY = 24;
const MAX_KEY_READ_BYTES = 512 * 1024;

// .env, .env.local, .env.production, .env.example, production.env ...
function isEnvFile(name) {
  if (name === '.env') return true;
  if (name.startsWith('.env.')) return true;
  if (name.endsWith('.env') && name.length > 4) return true;
  return false;
}

function isTemplate(name) {
  return /\.(example|sample|template|dist|defaults?)$/i.test(name) || /example|sample|template/i.test(name);
}

// Parses KEY=value pairs. Handles `export`, quotes, inline comments and multi-line quoted values.
function parseEntries(text) {
  const entries = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.\-]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1];
    const startLine = i + 1;
    let raw = m[2];
    let value;
    const q = raw[0];
    if (q === '"' || q === "'" || q === '`') {
      let body = raw.slice(1);
      let end = body.indexOf(q);
      // multi-line quoted value
      while (end === -1 && i + 1 < lines.length) {
        i++;
        body += '\n' + lines[i];
        end = body.indexOf(q);
      }
      value = end === -1 ? body : body.slice(0, end);
      if (q === '"') value = value.replace(/\\n/g, '\n');
    } else {
      value = raw.replace(/\s+#.*$/, '').trim();
    }
    entries.push({ key, value, line: startLine });
  }
  return entries;
}

const parseKeys = (text) => [...new Set(parseEntries(text).map((e) => e.key))];

const PROJECT_MARKERS = [
  'package.json', '.git', 'go.mod', 'pyproject.toml', 'requirements.txt', 'Cargo.toml',
  'composer.json', 'Gemfile', 'pom.xml', 'build.gradle', 'docker-compose.yml', 'docker-compose.yaml',
];
const GENERIC_DIRS = new Set(['config', 'configs', 'env', 'envs', 'environments', '.config', 'settings', 'secrets', 'server', 'backend', 'frontend', 'api', 'web', 'app', 'apps', 'src']);
const exists = (p) => fs.access(p).then(() => true, () => false);

// Project name: the .env's own folder, unless that folder has a generic name (config, src, ...)
// and no project marker, in which case climb to its parent (up to 4 levels).
async function findProject(dir) {
  let cur = dir;
  for (let i = 0; i < 4; i++) {
    const base = path.basename(cur);
    if (!GENERIC_DIRS.has(base.toLowerCase())) return { name: base, root: cur };
    for (const m of PROJECT_MARKERS) {
      if (await exists(path.join(cur, m))) return { name: base, root: cur };
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return { name: path.basename(dir), root: dir };
}

async function describeFile(full) {
  const st = await fs.stat(full);
  let entries = [];
  if (st.size <= MAX_KEY_READ_BYTES) {
    try { entries = parseEntries(await fs.readFile(full, 'utf8')); } catch { /* unreadable */ }
  }
  const name = path.basename(full);
  const dir = path.dirname(full);
  const project = await findProject(dir);
  return {
    path: full,
    name,
    dir,
    project: project.name,
    projectRoot: project.root,
    size: st.size,
    mtime: st.mtimeMs,
    entries,
    template: isTemplate(name),
  };
}

/**
 * scan(roots, { skip, signal, onProgress }) -> { files, dirsScanned, errors, cancelled }
 */
async function scan(roots, { skip = DEFAULT_SKIP, signal, onProgress } = {}) {
  const skipSet = new Set(skip);
  const queue = [...roots];
  const files = [];
  let dirsScanned = 0;
  let errors = 0;
  let lastReport = 0;

  const report = (dir, force) => {
    const now = Date.now();
    if (!onProgress || (!force && now - lastReport < 150)) return;
    lastReport = now;
    onProgress({ dirsScanned, found: files.length, current: dir });
  };

  async function readDir(dir) {
    let handle;
    try {
      handle = await fs.opendir(dir);
    } catch {
      errors++;
      return;
    }
    dirsScanned++;
    try {
      for await (const ent of handle) {
        if (signal && signal.aborted) break;
        if (ent.isSymbolicLink()) continue;
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          if (!skipSet.has(ent.name)) queue.push(full);
        } else if (ent.isFile() && isEnvFile(ent.name)) {
          try { files.push(await describeFile(full)); } catch { errors++; }
        }
      }
    } catch {
      errors++;
    }
    report(dir);
  }

  await new Promise((resolve) => {
    let active = 0;
    const pump = () => {
      while (!(signal && signal.aborted) && active < CONCURRENCY && queue.length) {
        const dir = queue.pop();
        active++;
        readDir(dir).finally(() => { active--; pump(); });
      }
      if (active === 0) resolve();
    };
    pump();
  });

  report('', true);
  return { files, dirsScanned, errors, cancelled: !!(signal && signal.aborted) };
}

module.exports = { scan, isEnvFile, parseEntries, parseKeys, describeFile, DEFAULT_SKIP };
