// Starts Env Finder at login (in the background, with a quiet rescan). macOS only.
//   node scripts/autostart.js        -> turn on
//   node scripts/autostart.js off    -> turn off
const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (process.platform !== 'darwin') { console.error('This script is for macOS.'); process.exit(1); }

const label = 'com.envfinder.app';
const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
const domain = `gui/${process.getuid()}`;
const unload = () => { try { execSync(`launchctl bootout ${domain} "${plist}"`, { stdio: 'ignore' }); } catch {} };

if (process.argv[2] === 'off') {
  unload();
  fs.rmSync(plist, { force: true });
  console.log('Env Finder will no longer start at login.');
  process.exit(0);
}

const projectDir = path.resolve(__dirname, '..');
const electronBin = require('electron');
const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

fs.mkdirSync(path.dirname(plist), { recursive: true });
fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${x(electronBin)}</string>
    <string>${x(projectDir)}</string>
    <string>--hidden</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
</dict>
</plist>
`);
unload();
console.log(`Installed ${plist}\nEnv Finder will start in the background each time you log in and rescan your folders.\nTurn it off with: npm run autostart:off`);
