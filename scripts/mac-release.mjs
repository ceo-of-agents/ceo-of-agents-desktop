// The release part of the Mac build, shared by `package:mac -- --release` and the release workflow's sign job
// (scripts/sign-mac.mjs): sign the app, notarize and staple it, make the disk image, sign, notarize and staple that,
// check it, and only then give it its name. Node built-ins only: the sign job installs nothing.
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DRY_RUN_IDENTITY, ENTITLEMENTS, TEAM_ID, must, notarize, run, signApp } from './mac-signing.mjs';

/** A self-signed app has no team, so library validation would stop Electron loading its own framework. */
export const DRY_RUN_ENTITLEMENT = 'com.apple.security.cs.disable-library-validation';

/** An entitlements plist with the dry run one added. The plist files that ship are never changed. */
export function dryRunPlist(xml) {
  const end = xml.lastIndexOf('</dict>');
  if (end < 0) throw new Error('not an entitlements plist');
  return `${xml.slice(0, end)}  <key>${DRY_RUN_ENTITLEMENT}</key>\n  <true/>\n${xml.slice(end)}`;
}

/** What the check of a release (or of a dry run) asks for. */
export function verifyRules(dryRun) {
  return {
    /** Team id, notarization tickets and Gatekeeper. */
    apple: !dryRun,
    /** Whether a signature's authority may be this one. */
    authority: (name) => (name === DRY_RUN_IDENTITY) === dryRun,
    entitlements: (expected) => (dryRun && expected ? { ...expected, [DRY_RUN_ENTITLEMENT]: true } : expected),
  };
}

/** Why a signature of `teamId` is not one of a release, or null. `required`: TEAM_ID must be set. */
export function teamProblem(teamId, { expected = TEAM_ID, required = false } = {}) {
  if (!expected) return required ? 'TEAM_ID is not set in scripts/mac-signing.mjs' : null;
  return teamId === expected ? null : `the team is ${teamId ?? 'none'}, not ${expected} (TEAM_ID in scripts/mac-signing.mjs)`;
}

/** A disk image with the app and a link to /Applications. */
export function makeImage({ appDir, image, runner = run }) {
  const staging = join(dirname(image), 'dmg-staging');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  must(runner, 'ditto', [appDir, join(staging, basename(appDir))], { stdio: 'inherit' });
  symlinkSync('/Applications', join(staging, 'Applications'));
  rmSync(image, { force: true });
  const volume = basename(appDir, '.app');
  must(runner, 'hdiutil', ['create', '-volname', volume, '-srcfolder', staging, '-ov', '-format', 'UDZO', image], { stdio: 'inherit' });
  rmSync(staging, { recursive: true, force: true });
}

/** Copies of the entitlements with the dry run one, in `dir`. */
function dryRunEntitlements(dir) {
  return Object.fromEntries(
    Object.entries(ENTITLEMENTS).map(([kind, file]) => {
      const copy = join(dir, basename(file));
      writeFileSync(copy, dryRunPlist(readFileSync(file, 'utf8')));
      return [kind, copy];
    }),
  );
}

/**
 * From the built app to a finished .dmg at `dmg`, or no file there at all. `dryRun`: a self-signed certificate, nothing
 * sent to Apple, and a check that only a dry run file passes.
 */
export function releaseApp({ appDir, dmg, identity, profile, keychain, test = false, dryRun = false, runner = run }) {
  const inherit = { stdio: 'inherit' };
  // No file of an earlier run stays under the release name.
  rmSync(dmg, { force: true });
  console.log('sign the app');
  if (dryRun) {
    const dir = mkdtempSync(join(tmpdir(), 'coa-dry-run-'));
    try {
      signApp(appDir, { identity, entitlements: dryRunEntitlements(dir), runner });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else signApp(appDir, { identity, runner });
  must(runner, 'codesign', ['--verify', '--deep', '--strict', appDir], inherit);

  /** Notarizes `file` and staples the ticket to `target`; a dry run sends nothing. */
  const apple = (file, target) => {
    notarize(file, profile, runner, keychain);
    must(runner, 'xcrun', ['stapler', 'staple', target], inherit);
  };
  if (!dryRun) {
    // The app is notarized and stapled by itself: the in-app update, and a first open with no network, use it outside
    // the disk image.
    console.log('notarize the app (Apple usually answers in a few minutes)');
    const zip = join(dirname(dmg), `${basename(appDir, '.app')}.zip`);
    try {
      must(runner, 'ditto', ['-c', '-k', '--keepParent', '--sequesterRsrc', appDir, zip], inherit);
      apple(zip, appDir);
    } finally {
      rmSync(zip, { force: true });
    }
  }

  // The image gets its final name only once it has passed every check.
  const image = dmg.replace(/\.dmg$/, '.unchecked.dmg');
  try {
    console.log('disk image');
    makeImage({ appDir, image, runner });
    must(runner, 'codesign', ['--force', '--timestamp', '--sign', identity, image], inherit);
    if (!dryRun) {
      console.log('notarize the disk image');
      apple(image, image);
    }
    const flags = [...(test ? ['--test'] : []), ...(dryRun ? ['--dry-run'] : [])];
    must(runner, 'node', ['scripts/verify-mac-release.mjs', image, ...flags], inherit);
    renameSync(image, dmg);
  } catch (e) {
    rmSync(image, { force: true });
    throw e;
  }
}
