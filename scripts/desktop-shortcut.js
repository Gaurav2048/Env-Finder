// Creates "Env Finder.app" on your Desktop that opens this project. macOS only.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (process.platform !== 'darwin') { console.error('This script is for macOS.'); process.exit(1); }

const projectDir = path.resolve(__dirname, '..');
const electronBin = require('electron'); // absolute path to the Electron binary
const appPath = path.join(os.homedir(), 'Desktop', 'Env Finder.app');

const q = (s) => `quoted form of "${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const script = `do shell script ${q(electronBin)} & " " & ${q(projectDir)} & " > /dev/null 2>&1 &"`;

fs.rmSync(appPath, { recursive: true, force: true });
execFileSync('osacompile', ['-o', appPath, '-e', script]);

// Use Electron's icon instead of the generic script icon.
const icon = path.join(path.dirname(electronBin), '..', 'Resources', 'electron.icns');
if (fs.existsSync(icon)) {
  fs.copyFileSync(icon, path.join(appPath, 'Contents', 'Resources', 'applet.icns'));
  execFileSync('touch', [appPath]);
}

console.log(`Created ${appPath}\nDouble-click it to open Env Finder. You can also drag it into your Dock.`);
