// Checks that a Mac .dmg is fit to publish (macOS only):
//   node scripts/verify-mac-release.mjs <file.dmg> [--test] [--require-team | --dry-run]
// --dry-run (the release workflow without a certificate) is for a self-signed file that is never published: it skips,
// saying so, only what cannot hold without Apple's certificate.
// Signed with a Developer ID, notarized and stapled, the disk image and the app in it; every Mach-O file with the
// hardened runtime and a secure timestamp, all of one team: TEAM_ID of mac-signing.mjs, skipped while that is not set,
// unless --require-team (what publishes a file built elsewhere). Every check is listed; exit 1 when any fails.
// The signer's name is never printed, only the team id.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unblocked } from './block-pycache.mjs';
import { teamProblem, verifyRules } from './mac-release.mjs';
import { ENTITLEMENTS, TEAM_ID, archProblem, entitled, executableReader, findCode, parseCodesign, run, sameEntitlements, signatureProblems } from './mac-signing.mjs';

const args = process.argv.slice(2);
const test = args.includes('--test');
const dryRun = args.includes('--dry-run');
const requireTeam = args.includes('--require-team');
const rules = verifyRules(dryRun);
const files = args.filter((a) => !a.startsWith('--'));
const dmg = files[0];
const options = ['--test', '--dry-run', '--require-team'];
if (files.length !== 1 || args.some((a) => a.startsWith('--') && !options.includes(a)) || (dryRun && requireTeam) || !existsSync(dmg)) {
  console.error(`usage: npm run verify:mac -- <file.dmg> [--test] [--require-team | --dry-run] (not found, unknown option or both of the last two: ${args.join(' ') || 'no argument'})`);
  process.exit(1);
}
const BUNDLE_ID = test ? 'io.github.iamgiolaga.ceo-of-agents.test' : 'io.github.iamgiolaga.ceo-of-agents';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
}
/** A check that only Apple's certificate can pass: skipped in a dry run, and said so. */
function apple(name, ok, detail) {
  if (rules.apple) check(name, ok(), detail);
  else console.log(`skip ${name} (dry run: needs Apple's certificate)`);
}
const passes = (cmd, cmdArgs) => run(cmd, cmdArgs).code === 0;
const signature = (path) => parseCodesign(run('codesign', ['-dvvv', path]).stderr);
function gatekeeper(path, ...how) {
  const r = run('spctl', ['-a', ...how, '-vv', path]);
  return { accepted: r.code === 0, notarized: /^source=Notarized Developer ID$/m.test(r.stderr) };
}
/** The entitlements in a signature, or of a plist file, as an object ({} for none). */
function toObject(xml) {
  if (!xml.trim()) return {};
  const r = run('plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml });
  return r.code === 0 ? JSON.parse(r.stdout) : null;
}
const signedEntitlements = (path) => toObject(run('codesign', ['-d', '--entitlements', '-', '--xml', path]).stdout);
const plistValue = (app, key) => run('plutil', ['-extract', key, 'raw', '-o', '-', join(app, 'Contents', 'Info.plist')]).stdout.trim();

const dmgInfo = signature(dmg);
const teamId = dmgInfo.teamId;
console.log(`checking ${dmg} (team: ${teamId ?? 'none'})${dryRun ? ' as a DRY RUN: not fit to publish' : ''}`);
check('disk image: signature is valid', passes('codesign', ['--verify', '--strict', dmg]));
const dmgProblems = signatureProblems(dmgInfo, { teamId, runtime: false, team: rules.apple });
check('disk image: Developer ID Application authority', !dmgProblems.includes('no Developer ID Application authority'));
check('disk image: secure timestamp', !dmgProblems.includes('no secure timestamp'));
check(`disk image: signed with the ${dryRun ? '' : 'not '}dry run certificate`, rules.authority(dmgInfo.authorities[0]));
apple('disk image: has a team id', () => !!teamId);
const releaseTeam = 'disk image: signed by the team of the releases';
if (!dryRun && !TEAM_ID && !requireTeam) console.log(`skip ${releaseTeam} (TEAM_ID is not set in scripts/mac-signing.mjs)`);
else {
  const problem = teamProblem(teamId, { required: requireTeam });
  apple(releaseTeam, () => !problem, problem);
}
apple('disk image: stapled notarization ticket', () => passes('xcrun', ['stapler', 'validate', dmg]));
apple('disk image: accepted by Gatekeeper', () => gatekeeper(dmg, '-t', 'open', '--context', 'context:primary-signature').accepted);

function checkApp(app) {
  const id = plistValue(app, 'CFBundleIdentifier');
  check(`app: bundle id ${BUNDLE_ID}`, id === BUNDLE_ID, `it is ${id}`);
  const ver = plistValue(app, 'CFBundleShortVersionString');
  check(`app: version ${version}`, ver === version, `it is ${ver}`);
  check('app: codesign --verify --deep --strict', passes('codesign', ['--verify', '--deep', '--strict', app]));
  const wrongArch = archProblem(join(app, 'Contents', 'MacOS', executableReader(app)('')));
  check('app: main executable is arm64 only', !wrongArch, wrongArch);
  // The files the build put in the bundled plugin, so that Python cannot write inside the signed app.
  const open = unblocked(join(app, 'Contents', 'Resources', 'plugin', 'ceo-of-agents'));
  check('app: Python cache blocked in the bundled plugin', !open.length, `missing in ${open.join(', ')}`);

  const code = findCode(app);
  const wrong = new Map();
  const note = (problem, file) => wrong.set(problem, [...(wrong.get(problem) ?? []), file]);
  for (const file of code.files) {
    const path = join(app, file);
    const info = signature(path);
    for (const problem of signatureProblems(info, { teamId, team: rules.apple })) note(problem, file);
    if (!rules.authority(info.authorities[0])) note('wrong certificate', file);
    const ent = signedEntitlements(path);
    if (!ent || 'com.apple.security.get-task-allow' in ent) note('get-task-allow', file);
  }
  const report = (name, problem) => {
    const list = wrong.get(problem) ?? [];
    check(`code: ${name}`, code.files.length > 0 && !list.length, `${list.length} of ${code.files.length} files, such as ${list.slice(0, 3).join(', ')}`);
  };
  console.log(`     ${code.files.length} Mach-O files in the app`);
  report('none signed ad-hoc', 'ad-hoc signature');
  report('Developer ID Application authority', 'no Developer ID Application authority');
  report(`signed with the ${dryRun ? '' : 'not '}dry run certificate`, 'wrong certificate');
  if (rules.apple) report('same team as the disk image', 'not the team of the disk image');
  else console.log("skip code: same team as the disk image (dry run: needs Apple's certificate)");
  report('hardened runtime', 'no hardened runtime');
  report('secure timestamp', 'no secure timestamp');
  report('no get-task-allow', 'get-task-allow');

  for (const { path, entitlements } of entitled(code.bundles)) {
    const expected = rules.entitlements(toObject(readFileSync(ENTITLEMENTS[entitlements], 'utf8')));
    const actual = signedEntitlements(path ? join(app, path) : app);
    check(
      `entitlements of ${path || 'the app'}: as in ${ENTITLEMENTS[entitlements]}${dryRun ? ', plus the dry run one' : ''}`,
      !!expected && sameEntitlements(actual, expected),
      `it has ${Object.keys(actual ?? {}).join(', ') || 'none'}`,
    );
  }
  apple('app: stapled notarization ticket', () => passes('xcrun', ['stapler', 'validate', app]));
  apple('app: Gatekeeper says Notarized Developer ID', () => gatekeeper(app, '-t', 'exec').notarized);
}

const mount = mkdtempSync(join(tmpdir(), 'coa-verify-'));
let mounted = false;
try {
  mounted = passes('hdiutil', ['attach', '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount, dmg]);
  check('disk image: mounts', mounted);
  if (mounted) {
    const apps = readdirSync(mount).filter((n) => n.endsWith('.app'));
    check('disk image: exactly one app', apps.length === 1, `${apps.length} apps`);
    if (apps.length === 1) checkApp(join(mount, apps[0]));
  }
} catch (e) {
  check('all checks ran', false, e.message);
} finally {
  if (mounted && !passes('hdiutil', ['detach', mount])) check('disk image: detached', passes('hdiutil', ['detach', '-force', mount]));
  // Only the empty folder: never a recursive delete of something that may still be mounted.
  try {
    rmdirSync(mount);
  } catch {
    console.error(`left behind: ${mount}`);
  }
}

const passed = dryRun ? 'all dry run checks passed: a dry run file is never published' : 'all checks passed';
console.log(failed ? `${failed} checks failed: do not publish this file` : passed);
process.exit(failed ? 1 : 0);
