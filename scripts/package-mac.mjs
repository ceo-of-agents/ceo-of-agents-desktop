// Mac build: out/CEO of Agents.app and out/CEO of Agents-<version>.dmg. No dependencies.
// By default the app is ad-hoc signed only (editing the bundle breaks Electron's signature and Apple Silicon refuses
// unsigned binaries): NOT a Developer ID signature, not notarized, and no certificate is looked for.
// With --release it is signed with a Developer ID, notarized and stapled, then checked (scripts/mac-signing.mjs and
// scripts/verify-mac-release.mjs); this needs the certificate and a notary keychain profile on this Mac.
// The main executable and the helper apps keep their Electron names: Electron finds its helpers by name.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appManifest } from './app-manifest.mjs';
import { blockPycache } from './block-pycache.mjs';
import { ensurePlugin } from './fetch-plugin.mjs';
import { makeImage, releaseApp } from './mac-release.mjs';
import { archProblem, parseArgs, preflight } from './mac-signing.mjs';
import { copyNew, copyNotices } from './notices.mjs';

/** A wrong option or a missing certificate is a plain message, not a stack trace. */
function orExit(f) {
  try {
    return f();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
// --test: its own name and bundle id, so macOS does not confuse a local test build with the installed app,
// and a marker in the app's package.json: its own data folder and no self-update (see scripts/app-manifest.mjs).
const { test: TEST, release: RELEASE } = orExit(() => parseArgs(process.argv.slice(2)));
const APP_NAME = TEST ? 'CEO of Agents Test' : 'CEO of Agents';
const BUNDLE_ID = TEST ? 'io.github.iamgiolaga.ceo-of-agents.test' : 'io.github.iamgiolaga.ceo-of-agents';
const ICON_SOURCE = 'assets/icon/icon.icns';

const sh = (cmd, args, stdio = 'inherit') => execFileSync(cmd, args, { stdio });
const pkg = JSON.parse(readFileSync('package.json', 'utf8'));

const electronApp = 'node_modules/electron/dist/Electron.app';
if (!existsSync(electronApp)) {
  throw new Error('node_modules/electron/dist/Electron.app is missing. Run: node node_modules/electron/install.js');
}
// The app is for Apple Silicon, whatever Mac builds it: on an Intel one npm installs the x64 Electron.
const wrongArch = archProblem(join(electronApp, 'Contents', 'MacOS', 'Electron'));
if (wrongArch) {
  throw new Error(`${wrongArch}. Run: rm -rf node_modules/electron/dist && ELECTRON_INSTALL_ARCH=arm64 node node_modules/electron/install.js`);
}
if (!existsSync(ICON_SOURCE)) throw new Error(`${ICON_SOURCE} is missing. Run: node scripts/render-icon.mjs`);

// Before the build: a release that cannot be signed or notarized fails at once.
const signing = orExit(() => preflight({ release: RELEASE }));

console.log('1/6 build');
sh('node', ['scripts/build.mjs']);

const out = 'out';
const appDir = join(out, `${APP_NAME}.app`);
const contents = join(appDir, 'Contents');
const resources = join(contents, 'Resources');
rmSync(appDir, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

console.log('2/6 copy Electron.app and the app');
sh('ditto', [electronApp, appDir]);
const appRes = join(resources, 'app');
mkdirSync(appRes, { recursive: true });
cpSync('dist', join(appRes, 'dist'), { recursive: true });
writeFileSync(join(appRes, 'package.json'), appManifest(pkg, { appName: APP_NAME, test: TEST }));

// The plugin at the pinned version (plugin-pin.json), copied before the ad-hoc signing so the signature covers it.
// The app loads it with --plugin-dir when no installed copy is found (src/main/system/bundled-plugin.ts).
cpSync(ensurePlugin(), join(resources, 'plugin', 'ceo-of-agents'), { recursive: true });
blockPycache(join(resources, 'plugin', 'ceo-of-agents')); // before the signing, see the module

// Licences, also before the signing. Electron's two files sit beside Electron.app in dist, so ditto does not bring them.
copyNotices(resources);
copyNew('node_modules/electron/dist/LICENSE', join(resources, 'LICENSE-Electron.txt'));
copyNew('node_modules/electron/dist/LICENSES.chromium.html', join(resources, 'LICENSES.chromium.html'));

console.log('3/6 icon');
rmSync(join(resources, 'electron.icns'), { force: true });
cpSync(ICON_SOURCE, join(resources, 'icon.icns'));

console.log('4/6 Info.plist');
const plist = join(contents, 'Info.plist');
const set = (key, value) => sh('plutil', ['-replace', key, '-string', value, plist]);
set('CFBundleName', APP_NAME);
set('CFBundleDisplayName', APP_NAME);
set('CFBundleIdentifier', BUNDLE_ID);
set('CFBundleShortVersionString', pkg.version);
set('CFBundleVersion', pkg.version);
set('CFBundleIconFile', 'icon.icns');
// macOS holds the app responsible for the commands its chats start: without this text it refuses their Apple events
// (osascript) instead of asking the user.
set('NSAppleEventsUsageDescription', `Tasks you run in ${APP_NAME} may need to control other apps on this Mac.`);

if (!signing) {
  console.log('5/6 ad-hoc sign (not a Developer ID signature)');
  sh('codesign', ['--force', '--deep', '--sign', '-', appDir]);
  sh('codesign', ['--verify', '--deep', '--strict', appDir]);
}
// The finished app must carry the licence notices.
for (const name of ['THIRD_PARTY_NOTICES.md', 'LICENSE-CEO-of-Agents.txt', 'LICENSE-Electron.txt', 'LICENSES.chromium.html']) {
  const file = join(resources, name);
  if (!existsSync(file) || statSync(file).size === 0) throw new Error(`${file} is missing or empty`);
}

const dmg = join(out, `${APP_NAME}-${pkg.version}.dmg`);
if (signing) {
  console.log('5/6 and 6/6 Developer ID sign, notarize, disk image, check');
  try {
    // The same function as the release workflow's sign job (scripts/sign-mac.mjs).
    releaseApp({ appDir, dmg, ...signing, test: TEST });
  } catch (e) {
    console.error(`release failed, no disk image left: ${e.message}`);
    process.exit(1);
  }
} else {
  console.log('6/6 disk image (unsigned)');
  makeImage({ appDir, image: dmg });
}

console.log(`done:\n  ${appDir}\n  ${dmg}`);
