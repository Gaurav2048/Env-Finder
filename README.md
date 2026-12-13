# Env Finder
<img width="1129" height="690" alt="Screenshot 2026-12-13 at 9 54 20 PM" src="https://github.com/user-attachments/assets/60500b69-a9df-4c10-bdd6-3f5b437fcfc1" />

A small Electron app that scans your folders for `.env` files and collects every token in them (**key, value and project name**) into one searchable table, so you have it the next time you need it.

## Run it

```bash
npm install
npm start
```

Requires Node 18+.

### Desktop shortcut and starting at login (macOS)

```bash
npm run shortcut        # puts "Env Finder.app" on your Desktop
npm run autostart       # starts Env Finder at every login (in the background, with a quiet rescan)
npm run autostart:off   # undo autostart
```

Both point at this folder. If you move the project, run them again.

## What it does

- **Scans** the folders you pick (your home folder by default) for `.env`, `.env.*` (`.env.local`, `.env.production`, ...) and `*.env` files.
- **Extracts every token**: `KEY=value`, `export KEY=value`, quoted values, multi-line quoted values, and values with inline `# comments` (the comment is removed).
- **Names the project** from the folder the file is in. If that folder has a generic name like `config/`, `src/` or `apps/`, it uses the parent instead. For example, `shop/apps/api/src/.env` is filed under **shop**.
- **One table**: Key | Value | Project | File:line. Group it by project or sort by key, filter to one project, and search across keys, values and project names.
- **Values are masked** until you click one, or turn on *Show values*. Each row has **Copy** (value only), **K=V** (`KEY=value`) and **↗** (show the file in Finder or Explorer).
- **×N badge**: shows when the same secret value is used in N different projects. Useful for spotting reused keys.
- **Remembers between runs.** If a file is deleted after you scanned it, its tokens are kept and marked *missing*, so you still have the last-known values.
- **Export** to CSV or JSON (plain text, so handle with care).
- Skips `node_modules`, `.git`, `.venv`, `Library`, `AppData` and similar folders. You can edit this list under *Excluded folders*.

## Where the data lives

Everything is saved to `env-vault.json` in the app's data folder. Click *Show vault file* to find it.

- macOS: `~/Library/Application Support/env-finder/`
- Windows: `%APPDATA%\env-finder\`
- Linux: `~/.config/env-finder/`

Because the file holds real secrets, it is **encrypted with your OS keychain** using Electron's `safeStorage`: Keychain on macOS, DPAPI on Windows, libsecret/kwallet on Linux. The footer shows a lock when encryption is active. On a Linux machine with no keyring, the file is saved unencrypted (with owner-only permissions), and the footer shows a warning.

## Files

| File | Purpose |
|---|---|
| `main.js` | Electron main process: window, encrypted vault, IPC handlers |
| `scanner.js` | Folder walker and `.env` parser, no Electron dependency |
| `preload.js` | Safe bridge between the UI and the main process |
| `renderer/` | UI (HTML, CSS, JS) |
