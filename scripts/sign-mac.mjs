// The release workflow's sign job: node scripts/sign-mac.mjs <app> <out.dmg> [--dry-run] (macOS only). From a built app
// to a signed, notarized, stapled and checked .dmg, with the same function as `package:mac -- --release`. The keychain
// is made before (scripts/ci/mac-keychain.mjs). A dry run signs with that script's self-signed certificate, sends
// nothing to Apple, and its file is named dry-run-*. Node built-ins only.
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseApp } from './mac-release.mjs';
import { IDENTITY_ENV, preflight } from './mac-signing.mjs';

/** The app, the disk image to make, and whether this is a dry run. A dry run file and only it is named dry-run-*. */
export function parseSignArgs(argv) {
  const dryRun = argv.includes('--dry-run');
  const rest = argv.filter((a) => a !== '--dry-run');
  const [appDir, dmg] = rest;
  if (rest.length !== 2 || rest.some((a) => a.startsWith('--')) || !appDir.endsWith('.app') || !dmg.endsWith('.dmg')) {
    throw new Error('usage: node scripts/sign-mac.mjs <file.app> <out.dmg> [--dry-run]');
  }
  if (basename(dmg).startsWith('dry-run-') !== dryRun) {
    throw new Error('a dry run file, and only a dry run file, is named dry-run-*.dmg');
  }
  return { appDir, dmg, dryRun };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { appDir, dmg, dryRun } = parseSignArgs(process.argv.slice(2));
    if (!existsSync(appDir)) throw new Error(`${appDir} does not exist`);
    const identity = process.env[IDENTITY_ENV];
    if (dryRun && !identity) throw new Error(`a dry run needs ${IDENTITY_ENV} (scripts/ci/mac-keychain.mjs prepare --dry-run sets it)`);
    const signing = dryRun ? { identity } : preflight({ release: true });
    releaseApp({ appDir, dmg, ...signing, dryRun });
    console.log(`done: ${dmg}`);
  } catch (e) {
    console.error(`release failed, no disk image left: ${e.message}`);
    process.exit(1);
  }
}
