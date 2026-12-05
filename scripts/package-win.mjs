// Local, unsigned Windows build (Windows only): out/win-unpacked/ and out/CEO-of-Agents-<version>-Setup.exe.
// Needs the Electron binary (node node_modules/electron/install.js) and NSIS (makensis). Not signed with any certificate:
// Windows SmartScreen may warn on first run. Layout mirrors package-mac.mjs: the app sits in resources/app.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { ensurePlugin } from './fetch-plugin.mjs';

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

// The uninstaller removes only what the installer wrote: one Delete per file, then RMDir (non-recursive) per folder, deepest first.
function uninstallList(root) {
  const nsis = (rel) => rel.replaceAll('$', '$$$$');
  const files = [];
  const dirs = [];
  const walk = (dir, rel) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}\\${e.name}` : e.name;
      if (e.isDirectory()) {
        dirs.push(r);
        walk(join(dir, e.name), r);
      } else files.push(r);
    }
  };
  walk(root, '');
  dirs.sort((a, b) => b.split('\\').length - a.split('\\').length || (a < b ? -1 : 1));
  return [
    ...files.map((f) => `Delete "$INSTDIR\\${nsis(f)}"`),
    ...dirs.map((d) => `RMDir "$INSTDIR\\${nsis(d)}"`),
  ].join('\r\n') + '\r\n';
}
const uninstList = join(out, 'uninstall-files.nsh');
writeFileSync(uninstList, uninstallList(unpacked));

console.log('4/5 installer (NSIS, unsigned)');
const setup = join(out, `CEO-of-Agents-${pkg.version}-Setup.exe`);
rmSync(setup, { force: true });
sh(makensis, [
  `/DVERSION=${pkg.version}`,
  `/DSRC_DIR=${unpacked}`,
  `/DOUT_FILE=${setup}`,
  `/DICON=${ICON}`,
  `/DUNINST_LIST=${uninstList}`,
  resolve('scripts/windows/installer.nsi'),
]);
if (!existsSync(setup)) throw new Error(`makensis did not produce ${setup}`);

console.log(`5/5 done:\n  ${unpacked}\n  ${setup}`);
