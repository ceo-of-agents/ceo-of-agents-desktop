// The temporary keychain of the release workflow's sign job (macOS only), node built-ins only:
//   node scripts/ci/mac-keychain.mjs prepare [--dry-run]   import the certificate and store the notary credentials
//   node scripts/ci/mac-keychain.mjs cleanup               delete it all and put the keychain search list back
// `prepare` is the only place the secrets are read (MAC_*, see SECRETS); the key files are deleted before it ends, and
// what follows needs no secret. With --dry-run a throwaway self-signed certificate goes through the same import; no
// trust setting is changed. Nothing here prints a password or a key.
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PROFILE,
  DRY_RUN_IDENTITY,
  IDENTITY_ENV,
  KEYCHAIN_ENV,
  PROFILE_ENV,
  chooseIdentity,
  must,
  parseIdentities,
  run,
} from '../mac-signing.mjs';

export const SECRETS = ['MAC_CERTIFICATE_P12_BASE64', 'MAC_CERTIFICATE_PASSWORD', 'MAC_NOTARY_KEY_P8', 'MAC_NOTARY_KEY_ID', 'MAC_NOTARY_ISSUER_ID'];
/** Apple's public "Developer ID Certification Authority" (G2), for a keychain that cannot chain the certificate. */
export const INTERMEDIATE = {
  url: 'https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer',
  sha256: 'f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a',
};

export const missingSecrets = (env) => SECRETS.filter((name) => !env[name]);

/** The keychains of `security list-keychains -d user` (one quoted path per line). */
export const parseKeychains = (output) => [...output.matchAll(/^\s*"(.*)"\s*$/gm)].map((m) => m[1]);

const statePath = (temp) => join(temp, 'coa-signing-state.json');

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`cannot download ${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** A self-signed code signing certificate and its key in a .p12, for a dry run. Apple's openssl: its .p12 imports. */
function dryRunCertificate(dir, password, runner) {
  const [config, key, cert, p12] = ['cert.cnf', 'cert.key', 'cert.pem', 'cert.p12'].map((f) => join(dir, f));
  writeFileSync(
    config,
    ['[req]', 'distinguished_name=dn', 'prompt=no', 'x509_extensions=ext', '[dn]', `CN=${DRY_RUN_IDENTITY}`, '[ext]',
      'basicConstraints=critical,CA:false', 'keyUsage=critical,digitalSignature', 'extendedKeyUsage=critical,codeSigning', ''].join('\n'),
  );
  const openssl = (args) => must(runner, '/usr/bin/openssl', args);
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-config', config, '-keyout', key, '-out', cert]);
  openssl(['pkcs12', '-export', '-inkey', key, '-in', cert, '-out', p12, '-passout', `pass:${password}`]);
  return p12;
}

/** Makes the keychain, and returns what the next steps need as environment variables. */
export async function prepare({ env, dryRun = false, runner = run, fetchFile = download }) {
  const missing = missingSecrets(env);
  if (dryRun && missing.length !== SECRETS.length) throw new Error('a dry run takes no secret, and one is set: not going on');
  if (!dryRun && missing.length) throw new Error(`missing secrets: ${missing.join(', ')}`);
  const temp = env.RUNNER_TEMP;
  if (!temp) throw new Error('RUNNER_TEMP is not set');
  if (existsSync(statePath(temp))) throw new Error('a signing keychain is there already: run cleanup first');
  process.umask(0o077);
  const security = (...args) => must(runner, 'security', args);
  const searchList = parseKeychains(security('list-keychains', '-d', 'user').stdout);
  const keys = mkdtempSync(join(temp, 'coa-keys-'));
  const keychain = join(temp, 'coa-signing.keychain-db');
  // Written first, so that cleanup works however far this gets.
  writeFileSync(statePath(temp), JSON.stringify({ keychain, keys, searchList }));
  try {
    const password = randomBytes(24).toString('hex');
    security('create-keychain', '-p', password, keychain);
    security('set-keychain-settings', '-lut', '21600', keychain);
    security('unlock-keychain', '-p', password, keychain);

    let p12 = join(keys, 'cert.p12');
    let p12Password = env.MAC_CERTIFICATE_PASSWORD;
    if (dryRun) {
      p12Password = randomBytes(24).toString('hex');
      p12 = dryRunCertificate(keys, p12Password, runner);
    } else writeFileSync(p12, Buffer.from(env.MAC_CERTIFICATE_P12_BASE64, 'base64'));
    // -T: only codesign may use the key. -x: it cannot be exported again.
    security('import', p12, '-k', keychain, '-f', 'pkcs12', '-P', p12Password, '-T', '/usr/bin/codesign', '-x');
    security('set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', password, keychain);
    security('list-keychains', '-d', 'user', '-s', keychain, ...searchList);

    // A self-signed certificate is never "valid" (-v); codesign signs with it all the same.
    const identities = () =>
      parseIdentities(security('find-identity', ...(dryRun ? [] : ['-v']), '-p', 'codesigning', keychain).stdout);
    let found = identities();
    if (!dryRun && !found.length) {
      const bytes = await fetchFile(INTERMEDIATE.url);
      if (createHash('sha256').update(bytes).digest('hex') !== INTERMEDIATE.sha256) {
        throw new Error(`${INTERMEDIATE.url} is not the expected certificate`);
      }
      const file = join(keys, 'intermediate.cer');
      writeFileSync(file, bytes);
      security('import', file, '-k', keychain);
      found = identities();
    }
    const identity = chooseIdentity(found, dryRun ? DRY_RUN_IDENTITY : undefined);
    if (dryRun) return { [IDENTITY_ENV]: identity.hash };

    const p8 = join(keys, 'notary.p8');
    writeFileSync(p8, `${env.MAC_NOTARY_KEY_P8.trim()}\n`);
    // Asks Apple whether the key works.
    must(runner, 'xcrun', [
      'notarytool', 'store-credentials', DEFAULT_PROFILE,
      '--key', p8, '--key-id', env.MAC_NOTARY_KEY_ID, '--issuer', env.MAC_NOTARY_ISSUER_ID,
      '--keychain', keychain,
    ]);
    return { [IDENTITY_ENV]: identity.hash, [PROFILE_ENV]: DEFAULT_PROFILE, [KEYCHAIN_ENV]: keychain };
  } finally {
    rmSync(keys, { recursive: true, force: true });
  }
}

/** Puts the search list back and deletes the keychain and any key file. Does all it can, then says what failed. */
export function cleanup({ env, runner = run }) {
  const file = env.RUNNER_TEMP && statePath(env.RUNNER_TEMP);
  if (!file || !existsSync(file)) return;
  const { keychain, keys, searchList } = JSON.parse(readFileSync(file, 'utf8'));
  const failed = [];
  if (runner('security', ['list-keychains', '-d', 'user', '-s', ...searchList]).code !== 0) failed.push('restore the search list');
  if (existsSync(keychain) && runner('security', ['delete-keychain', keychain]).code !== 0) failed.push('delete the keychain');
  rmSync(keys, { recursive: true, force: true });
  if (failed.length) throw new Error(`cleanup could not: ${failed.join(', ')}`);
  rmSync(file, { force: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...flags] = process.argv.slice(2);
  try {
    if (command === 'prepare' && flags.every((f) => f === '--dry-run')) {
      const vars = await prepare({ env: process.env, dryRun: flags.length > 0 });
      const lines = Object.entries(vars).map(([k, v]) => `${k}=${v}\n`).join('');
      if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, lines);
      else process.stdout.write(lines);
      console.log('signing keychain ready');
    } else if (command === 'cleanup' && !flags.length) cleanup({ env: process.env });
    else throw new Error('usage: node scripts/ci/mac-keychain.mjs prepare [--dry-run] | cleanup');
  } catch (e) {
    console.error(`::error::${e.message}`);
    process.exit(1);
  }
}
