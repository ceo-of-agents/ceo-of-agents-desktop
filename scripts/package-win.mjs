// Local, unsigned Windows build (Windows only): out/win-unpacked/ and out/CEO-of-Agents-<version>-Setup.exe.
// Needs the Electron binary (node node_modules/electron/install.js) and NSIS (makensis). Not signed with any certificate:
// Windows SmartScreen may warn on first run. Layout mirrors package-mac.mjs: the app sits in resources/app.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { ensurePlugin } from './fetch-plugin.mjs';
import { ensurePython } from './fetch-python.mjs';
import { copyNotices } from './notices.mjs';
import { pycacheList, pythonDefines, uninstallList } from './windows/file-lists.mjs';

if (process.platform !== 'win32') {
  console.error('package-win.mjs runs on Windows only (it edits a .exe and runs NSIS). On macOS use: npm run package:mac');
  process.exit(1);
}

const APP_NAME = 'CEO of Agents';
const PUBLISHER = 'CEO of Agents contributors';
const ICON = resolve('assets/icon/icon.ico');
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const sh = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });

const electronDist = resolve('node_modules/electron/dist');
if (!existsSync(join(electronDist, 'electron.exe'))) {
  throw new Error('node_modules/electron/dist/electron.exe is missing. Run: node node_modules/electron/install.js');
}
if (!existsSync(ICON)) throw new Error(`${ICON} is missing. Run: node scripts/render-icon.mjs`);

function findMakensis() {
  const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
  for (const k of ['ProgramFiles(x86)', 'ProgramFiles']) if (process.env[k]) dirs.push(join(process.env[k], 'NSIS'));
  for (const d of dirs) {
    const f = join(d, 'makensis.exe');
    if (existsSync(f)) return f;
  }
  throw new Error('makensis.exe not found on PATH or in %ProgramFiles(x86)%\\NSIS. Install NSIS (https://nsis.sourceforge.io or: choco install nsis).');
}
const makensis = findMakensis();

console.log('1/5 build');
sh(process.execPath, ['scripts/build.mjs']);

const out = resolve('out');
const unpacked = join(out, 'win-unpacked');
rmSync(unpacked, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

console.log('2/5 copy Electron and the app');
cpSync(electronDist, unpacked, { recursive: true });
rmSync(join(unpacked, 'resources', 'default_app.asar'), { force: true });
const appRes = join(unpacked, 'resources', 'app');
mkdirSync(appRes, { recursive: true });
cpSync('dist', join(appRes, 'dist'), { recursive: true });
writeFileSync(
  join(appRes, 'package.json'),
  JSON.stringify({ name: pkg.name, productName: pkg.productName ?? APP_NAME, version: pkg.version, main: pkg.main }, null, 2) + '\n',
);
// The plugin at the pinned version (plugin-pin.json), copied before the uninstall list is built from this tree.
cpSync(ensurePlugin(), join(unpacked, 'resources', 'plugin', 'ceo-of-agents'), { recursive: true });
// The embeddable Python at the pinned version (python-pin.json), for the architecture of the Electron being packaged
// (the same choice as electron's own install script), with the licence texts its zip does not carry.
const pythonDir = join(unpacked, 'resources', 'python');
cpSync(await ensurePython(process.env.npm_config_arch || process.arch), pythonDir, { recursive: true });
cpSync('assets/licenses/python-incorporated-software.txt', join(pythonDir, 'LICENSE-incorporated-software.txt'));
cpSync('assets/licenses/python-additional-software.txt', join(pythonDir, 'LICENSE-additional-software.txt'));
// The licences of Electron and Chromium come with the copy of dist; the notices and the app's licence go next to them.
for (const f of ['LICENSE', 'LICENSES.chromium.html']) {
  if (!existsSync(join(unpacked, f))) throw new Error(`${join(unpacked, f)} is missing: Electron's licence files must ship with the app`);
}
copyNotices(unpacked);
const exe = join(unpacked, `${APP_NAME}.exe`);
renameSync(join(unpacked, 'electron.exe'), exe);

console.log('3/5 icon and version info (rcedit)');
const { rcedit } = await import('rcedit');
await rcedit(exe, {
  icon: ICON,
  'file-version': pkg.version,
  'product-version': pkg.version,
  'version-string': {
    ProductName: APP_NAME,
    FileDescription: APP_NAME,
    CompanyName: PUBLISHER,
    LegalCopyright: `Copyright (c) ${PUBLISHER}`,
    OriginalFilename: `${APP_NAME}.exe`,
    InternalName: APP_NAME,
  },
});

const uninstList = join(out, 'uninstall-files.nsh');
writeFileSync(uninstList, uninstallList(unpacked));
const pycache = join(out, 'pycache-folders.nsh');
writeFileSync(pycache, pycacheList(unpacked));
const pythonInclude = join(out, 'python-defines.nsh');
writeFileSync(pythonInclude, pythonDefines(readFileSync('scripts/windows/stop-shipped-python.ps1', 'utf8')));

console.log('4/5 installer (NSIS, unsigned)');
const setup = join(out, `CEO-of-Agents-${pkg.version}-Setup.exe`);
rmSync(setup, { force: true });
sh(makensis, [
  `/DVERSION=${pkg.version}`,
  `/DSRC_DIR=${unpacked}`,
  `/DOUT_FILE=${setup}`,
  `/DICON=${ICON}`,
  `/DUNINST_LIST=${uninstList}`,
  `/DPYCACHE_LIST=${pycache}`,
  `/DPYTHON_DEFINES=${pythonInclude}`,
  resolve('scripts/windows/installer.nsi'),
]);
if (!existsSync(setup)) throw new Error(`makensis did not produce ${setup}`);

console.log(`5/5 done:\n  ${unpacked}\n  ${setup}`);
