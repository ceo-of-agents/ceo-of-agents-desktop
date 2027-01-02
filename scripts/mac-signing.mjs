// Developer ID signing and notarization of the Mac build, shared by package-mac.mjs and verify-mac-release.mjs.
// Signing goes inside out (Apple advises against --deep for signing): every Mach-O file, then every nested bundle,
// deepest first, then the app. No password, key or Apple ID is handled here: the notary credentials stay in a keychain
// profile, made with `xcrun notarytool store-credentials` (once by hand; in CI by scripts/ci/mac-keychain.mjs).
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

export const IDENTITY_ENV = 'COA_MAC_SIGN_IDENTITY';
export const PROFILE_ENV = 'COA_MAC_NOTARY_PROFILE';
export const DEFAULT_PROFILE = 'ceo-of-agents-notary';
/** A keychain that holds the notary profile, when it is not the login keychain (the release workflow's temporary one). */
export const KEYCHAIN_ENV = 'COA_MAC_NOTARY_KEYCHAIN';
export const ENTITLEMENTS = { app: 'assets/mac/entitlements.app.plist', helper: 'assets/mac/entitlements.helper.plist' };
const AUTHORITY = 'Developer ID Application:';
/** The self-signed certificate of a dry run (no Apple certificate): never a release. */
export const DRY_RUN_IDENTITY = `${AUTHORITY} Dry run`;
/**
 * The Apple team that signs the releases (public: it is in every signed app). Set it when the certificate exists; until
 * then the fallback refuses to run.
 */
export const TEAM_ID = null;

/** Runs a program and returns how it ended; never throws. `stdio` as for spawnSync. */
export function run(cmd, args, { input, stdio } = {}) {
  const r = spawnSync(cmd, args, { input, stdio, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: r.error ? null : r.status, stdout: r.stdout ?? '', stderr: r.error ? r.error.message : (r.stderr ?? '') };
}

export function must(runner, cmd, args, options) {
  const r = runner(cmd, args, options);
  if (r.code !== 0) throw new Error(`${cmd} ${args[0]} failed${r.stderr ? `: ${r.stderr.trim()}` : ''}`);
  return r;
}

/** Why `executable` cannot ship (the app is for Apple Silicon only), or null when it is exactly arm64. */
export function archProblem(executable, runner = run) {
  const r = runner('lipo', ['-archs', executable]);
  const archs = r.code === 0 ? r.stdout.trim() : '';
  return archs === 'arm64' ? null : `${executable} is ${archs || 'not readable by lipo'}, not arm64 only`;
}

/** The options of package-mac.mjs. Anything else is an error. */
export function parseArgs(argv) {
  const unknown = argv.filter((a) => a !== '--test' && a !== '--release');
  if (unknown.length) throw new Error(`unknown option: ${unknown.join(' ')} (known: --test, --release)`);
  return { test: argv.includes('--test'), release: argv.includes('--release') };
}

/** The identities in `security find-identity -v -p codesigning` output, each once. */
export function parseIdentities(output) {
  const found = new Map();
  for (const m of output.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"(.*)"(?:\s+\(CSSMERR_\w+\))?\s*$/gm)) found.set(m[1], { hash: m[1], name: m[2] });
  return [...found.values()];
}

/** The one Developer ID Application identity to sign with; `wanted` (hash or full name) chooses between several. */
export function chooseIdentity(identities, wanted) {
  const ids = identities.filter((i) => i.name.startsWith(AUTHORITY));
  if (!ids.length) {
    throw new Error('no "Developer ID Application" certificate with its private key in the keychain (security find-identity -v -p codesigning).');
  }
  const match = wanted ? ids.filter((i) => i.hash === wanted.toUpperCase() || i.name === wanted) : ids;
  if (!match.length) throw new Error(`${IDENTITY_ENV} matches no "Developer ID Application" certificate in the keychain.`);
  if (match.length > 1) {
    throw new Error(`several "Developer ID Application" certificates: set ${IDENTITY_ENV} to the hash of one (${match.map((i) => i.hash).join(', ')}).`);
  }
  return match[0];
}

const inKeychain = (keychain) => (keychain ? ['--keychain', keychain] : []);

/** What a release build needs, checked before anything is built. Null without --release: no certificate is looked for. */
export function preflight({ release, env = process.env, runner = run }) {
  if (!release) return null;
  const list = must(runner, 'security', ['find-identity', '-v', '-p', 'codesigning']);
  const identity = chooseIdentity(parseIdentities(list.stdout), env[IDENTITY_ENV]);
  const profile = env[PROFILE_ENV] || DEFAULT_PROFILE;
  const keychain = env[KEYCHAIN_ENV] || undefined;
  const check = runner('xcrun', ['notarytool', 'history', '--keychain-profile', profile, ...inKeychain(keychain)], { stdio: 'ignore' });
  if (check.code !== 0) {
    throw new Error(
      `the notary credentials in keychain profile "${profile}" do not work (missing, wrong, or Apple cannot be reached). ` +
        `Create the profile once with: xcrun notarytool store-credentials ${profile} (or name another with ${PROFILE_ENV}).`,
    );
  }
  return { identity: identity.hash, profile, keychain };
}

/** True when the first bytes are those of a Mach-O file, thin or fat. */
export function isMachO(head) {
  if (head.length < 8) return false;
  const magic = head.readUInt32BE(0);
  if ([0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(magic)) return true;
  // A Java class file starts with the same 0xcafebabe; what follows there is its version, 45 or more.
  if (magic === 0xcafebabe || magic === 0xcafebabf) return head.readUInt32BE(4) > 0 && head.readUInt32BE(4) < 45;
  if (magic === 0xbebafeca || magic === 0xbfbafeca) return head.readUInt32LE(4) > 0 && head.readUInt32LE(4) < 45;
  return false;
}

function headOf(file) {
  const head = Buffer.alloc(8);
  const fd = openSync(file, 'r');
  try {
    return head.subarray(0, readSync(fd, head, 0, 8, 0));
  } finally {
    closeSync(fd);
  }
}

/** The Mach-O files and nested bundles of the app, as paths relative to it ("/" separated). Links are not followed. */
export function findCode(appDir) {
  const files = [];
  const bundles = [];
  const walk = (rel) => {
    for (const entry of readdirSync(join(appDir, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        const plist = /\.(app|xpc)$/.test(entry.name) ? 'Contents/Info.plist' : entry.name.endsWith('.framework') ? 'Resources/Info.plist' : null;
        if (plist && existsSync(join(appDir, path, plist))) bundles.push(path);
        walk(path);
      } else if (entry.isFile() && isMachO(headOf(join(appDir, path)))) files.push(path);
    }
  };
  walk('');
  return { files, bundles };
}

const isHelper = (bundle) => /^Contents\/Frameworks\/[^/]+\.app$/.test(bundle);

/** True for the file that signing `bundle` ("" is the app itself) signs: its main executable. */
function isMainExecutable(file, bundle, executableOf) {
  const prefix = bundle ? `${bundle}/` : '';
  if (!file.startsWith(prefix)) return false;
  const rest = file.slice(prefix.length);
  if (bundle.endsWith('.framework')) {
    const name = basename(bundle, '.framework');
    return rest === name || (rest.startsWith('Versions/') && rest.split('/').length === 3 && rest.endsWith(`/${name}`));
  }
  return rest === `Contents/MacOS/${executableOf(bundle)}`;
}

/**
 * What to sign, in order: the Mach-O files that no bundle signs by itself (deepest first), the nested bundles (deepest
 * first), the app (path ""). `entitlements` is 'app', 'helper' or null.
 */
export function signingPlan({ files, bundles }, executableOf) {
  const depth = (p) => p.split('/').length;
  const deepestFirst = (a, b) => depth(b) - depth(a) || Number(a.endsWith('.app')) - Number(b.endsWith('.app')) || a.localeCompare(b);
  const loose = files.filter((f) => !['', ...bundles].some((b) => isMainExecutable(f, b, executableOf)));
  return [
    ...loose.sort(deepestFirst).map((path) => ({ path, entitlements: null })),
    ...[...bundles].sort(deepestFirst).map((path) => ({ path, entitlements: isHelper(path) ? 'helper' : null })),
    { path: '', entitlements: 'app' },
  ];
}

/** The app and its helper apps: the paths that carry entitlements. */
export const entitled = (bundles) => [{ path: '', entitlements: 'app' }, ...bundles.filter(isHelper).map((path) => ({ path, entitlements: 'helper' }))];

/**
 * The main executable's name of a bundle of the app (macOS only): CFBundleExecutable, else the bundle's own name, as
 * macOS takes it (Electron's helper apps have no such key).
 */
export const executableReader = (appDir, runner = run) => (bundle) => {
  const r = runner('plutil', ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', join(appDir, bundle, 'Contents', 'Info.plist')]);
  return (r.code === 0 && r.stdout.trim()) || basename(bundle || appDir, '.app');
};

export function signArgs({ path, identity, entitlements, timestamp = true }) {
  return [
    '--force',
    ...(timestamp ? ['--timestamp'] : []),
    '--options',
    'runtime',
    ...(entitlements ? ['--entitlements', entitlements] : []),
    '--sign',
    identity,
    path,
  ];
}

/** Signs the whole app inside out with the hardened runtime (macOS only). */
export function signApp(appDir, { identity, entitlements = ENTITLEMENTS, timestamp = true, runner = run }) {
  must(runner, 'xattr', ['-cr', appDir]);
  for (const step of signingPlan(findCode(appDir), executableReader(appDir, runner))) {
    const path = step.path ? join(appDir, step.path) : appDir;
    must(runner, 'codesign', signArgs({ path, identity, timestamp, entitlements: step.entitlements && entitlements[step.entitlements] }));
  }
}

/** `notarytool submit --output-format json`: accepted only on status "Accepted". */
export function parseNotaryResult(stdout) {
  let doc;
  try {
    doc = JSON.parse(stdout);
  } catch {
    doc = null;
  }
  const text = (v) => (typeof v === 'string' && v ? v : null);
  const status = text(doc?.status);
  return { accepted: status === 'Accepted', id: text(doc?.id), status };
}

/** Sends `file` to Apple and waits. Throws, after printing Apple's log, unless it is accepted. */
export function notarize(file, profile, runner = run, keychain = undefined) {
  const credentials = ['--keychain-profile', profile, ...inKeychain(keychain)];
  const args = ['notarytool', 'submit', file, ...credentials, '--wait', '--output-format', 'json'];
  const r = runner('xcrun', args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const result = parseNotaryResult(r.stdout);
  if (result.accepted && r.code === 0) return result.id;
  if (result.id) {
    console.error(`notarization submission ${result.id}: ${result.status ?? 'no status'}`);
    runner('xcrun', ['notarytool', 'log', result.id, ...credentials], { stdio: 'inherit' });
  }
  throw new Error(`Apple did not accept ${basename(file)} (status: ${result.status ?? 'none'}, submission: ${result.id ?? 'none'})`);
}

/** What `codesign -dvvv` says about a signature (it writes to stderr). */
export function parseCodesign(output) {
  const all = (key) => [...output.matchAll(new RegExp(`^${key}=(.*)$`, 'gm'))].map((m) => m[1].trim());
  const flags = /\bflags=0x[0-9a-f]+\(([^)]*)\)/.exec(output)?.[1].split(',') ?? [];
  const team = all('TeamIdentifier')[0];
  const timestamp = all('Timestamp')[0];
  return {
    authorities: all('Authority'),
    teamId: team && team !== 'not set' ? team : null,
    runtime: flags.includes('runtime'),
    adhoc: flags.includes('adhoc') || all('Signature').includes('adhoc'),
    // "Signed Time" is the signer's own clock, not a secure timestamp.
    timestamp: timestamp && timestamp !== 'none' ? timestamp : null,
  };
}

/**
 * What is wrong with one signature for a release; `runtime: false` for the disk image, which has no code to harden;
 * `team: false` only in a dry run, whose certificate has no team.
 */
export function signatureProblems(info, { teamId, runtime = true, team = true }) {
  const problems = [];
  if (info.adhoc) problems.push('ad-hoc signature');
  if (!info.authorities[0]?.startsWith(AUTHORITY)) problems.push('no Developer ID Application authority');
  if (!info.timestamp) problems.push('no secure timestamp');
  if (runtime && !info.runtime) problems.push('no hardened runtime');
  if (team && (!teamId || info.teamId !== teamId)) problems.push('not the team of the disk image');
  return problems;
}

/** True when both have the same keys with the same values. */
export function sameEntitlements(actual, expected) {
  const norm = (o) => JSON.stringify(Object.entries(o ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  return norm(actual) === norm(expected);
}
