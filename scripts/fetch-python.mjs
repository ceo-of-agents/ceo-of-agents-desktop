// Fetches the official embeddable Python for Windows at the version pinned in python-pin.json into build/python/<arch>, laid
// out as the app ships it (resources/python). The Windows package script copies it into the app; nothing is shipped on macOS.
// Only files are handled and nothing is executed, so it runs on any system. No secrets.
// Run: npm run fetch-python [-- x64|arm64]. Fails (non-zero exit) when the download differs from the pin.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Where the fetched Python lands, relative to the repo root (one folder per architecture below it). */
export const PYTHON_BUILD_DIR = join('build', 'python');
/** The two folders inside it that go on PATH, one name each; the folder above holds the runtime and is not on PATH. */
export const PYTHON3_DIR = 'as-python3';
export const PYTHON_DIR = 'as-python';
export const ARCHES = ['x64', 'arm64'];
const RETRIES = 2;
const TIMEOUT_MS = 180_000;

/** "3.15.3" gives "315", as in python315.dll. */
export const versionTag = (version) => version.split('.').slice(0, 2).join('');

/** Reads and checks the pin file. Throws a plain Error when a field is missing or not as expected. */
export function readPin(file) {
  const pin = JSON.parse(readFileSync(file, 'utf8'));
  if (typeof pin.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(pin.version)) throw new Error('python-pin.json: "version" must be like 3.15.3');
  for (const arch of ARCHES) {
    const e = pin[arch];
    if (!e || typeof e !== 'object') throw new Error(`python-pin.json: "${arch}" is missing`);
    const prefix = `https://www.python.org/ftp/python/${pin.version}/`;
    if (typeof e.url !== 'string' || !e.url.startsWith(prefix) || !/^[A-Za-z0-9._-]+\.zip$/.test(e.url.slice(prefix.length))) {
      throw new Error(`python-pin.json: "${arch}.url" must be a zip under ${prefix}`);
    }
    if (typeof e.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(e.sha256)) throw new Error(`python-pin.json: "${arch}.sha256" must be 64 hex characters`);
    if (!Number.isInteger(e.size) || e.size <= 0) throw new Error(`python-pin.json: "${arch}.size" must be a positive integer`);
  }
  return pin;
}

/** Pure check of downloaded bytes against one pin entry. Returns the list of problems (empty when they match). */
export function verifyDownload(entry, data) {
  if (data.length !== entry.size) return [`size is ${data.length} bytes, the pin says ${entry.size}`];
  const sha256 = createHash('sha256').update(data).digest('hex');
  return sha256 === entry.sha256 ? [] : [`SHA-256 is ${sha256}, the pin says ${entry.sha256}`];
}

/**
 * The first entry of a zip that must not be unpacked, as a sentence, or null: a link, or a name that is absolute, has `..`,
 * a backslash or a drive letter. Reads the central directory, where the link bit is.
 */
export function unsafeEntry(zip) {
  const b = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) return 'the file is not a zip';
  let p = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) return 'the zip directory is damaged';
    const nameLength = b.readUInt16LE(p + 28);
    const name = b.toString('utf8', p + 46, p + 46 + nameLength);
    if (((b.readUInt32LE(p + 38) >>> 16) & 0o170000) === 0o120000) return `"${name}" is a link`;
    if (/^([/\\]|[A-Za-z]:)/.test(name) || name.includes('\\') || name.includes('\0') || name.split('/').includes('..')) {
      return `"${name}" is not a safe path`;
    }
    p += 46 + nameLength + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return null;
}

/** Unpacks the verified zip into `target` (an empty or missing folder) and builds the installed layout there. */
export function unpackLayout(zip, version, target) {
  const bad = unsafeEntry(zip);
  if (bad) throw new Error(`the Python zip is refused: ${bad}`);
  mkdirSync(target, { recursive: true });
  for (const [name, data] of Object.entries(unzipSync(zip))) {
    if (name.endsWith('/')) continue;
    const file = join(target, ...name.split('/'));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data, { flag: 'wx' });
  }
  const tag = versionTag(version);
  const dll = `python${tag}.dll`;
  const pth = `python${tag}._pth`;
  for (const f of ['python.exe', dll, pth, `python${tag}.zip`, 'vcruntime140.dll', 'LICENSE.txt']) {
    if (!existsSync(join(target, f))) throw new Error(`the Python zip has no ${f}`);
  }
  // installer.nsi deletes only the folders it knows, so the runtime must be flat.
  if (readdirSync(target, { withFileTypes: true }).some((e) => e.isDirectory())) throw new Error('the Python zip has folders');

  // One folder per name, each with what the interpreter needs to start and nothing else: the other DLLs of the runtime
  // (OpenSSL, SQLite, libffi) must not be found through PATH by other programs.
  const dlls = readdirSync(target).filter((f) => f === dll || /^vcruntime140.*\.dll$/.test(f));
  for (const [folder, name] of [[PYTHON3_DIR, 'python3.exe'], [PYTHON_DIR, 'python.exe']]) {
    const dir = join(target, folder);
    mkdirSync(dir);
    copyFileSync(join(target, 'python.exe'), join(dir, name));
    for (const f of dlls) copyFileSync(join(target, f), join(dir, f));
    // The same isolated mode as the runtime folder, with the standard library and the extension modules taken from there.
    writeFileSync(join(dir, pth), `..\\python${tag}.zip\r\n..\r\n`);
  }
  for (const f of ['python.exe', 'pythonw.exe']) rmSync(join(target, f), { force: true });
}

/** Downloads one pin entry. A failed or cut download is tried again twice; a wrong hash fails at once. */
export async function download(entry, { fetchImpl = fetch } = {}) {
  let failure = '';
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    let data;
    try {
      const res = await fetchImpl(entry.url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      data = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
      continue;
    }
    const problems = verifyDownload(entry, data);
    if (problems.length === 0) return data;
    failure = problems.join('; ');
    if (data.length === entry.size) break; // the whole file arrived and it is not the pinned one
  }
  throw new Error(`cannot download ${entry.url}: ${failure}`);
}

/** The marker next to the Python folder that records which zip it was built from. */
const markerOf = (dir) => `${dir}.sha256`;

/** Makes sure `<root>/build/python/<arch>` holds the pinned Python; returns its path. */
export async function ensurePython(arch, rootDir = root, options = {}) {
  const pin = readPin(join(rootDir, 'python-pin.json'));
  if (!ARCHES.includes(arch)) throw new Error(`no pinned Python for the architecture "${arch}" (python-pin.json has ${ARCHES.join(' and ')})`);
  const entry = pin[arch];
  const target = join(rootDir, PYTHON_BUILD_DIR, arch);
  const marker = markerOf(target);
  if (existsSync(join(target, PYTHON3_DIR, 'python3.exe')) && existsSync(marker) && readFileSync(marker, 'utf8').trim() === entry.sha256) {
    console.log(`Python ${pin.version} (${arch}) already in ${join(PYTHON_BUILD_DIR, arch)}`);
    return target;
  }
  console.log(`fetching ${entry.url}`);
  const tmp = mkdtempSync(join(tmpdir(), 'coa-python-'));
  try {
    const staged = join(tmp, 'python');
    unpackLayout(await download(entry, options), pin.version, staged);
    rmSync(marker, { force: true });
    rmSync(target, { recursive: true, force: true });
    mkdirSync(dirname(target), { recursive: true });
    try {
      renameSync(staged, target);
    } catch {
      cpSync(staged, target, { recursive: true }); // another drive: rename is not possible
    }
    writeFileSync(marker, `${entry.sha256}\n`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`Python ${pin.version} (${arch}) in ${join(PYTHON_BUILD_DIR, arch)}`);
  return target;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await ensurePython(process.argv[2] ?? process.arch);
  } catch (e) {
    console.error(`fetch-python: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
