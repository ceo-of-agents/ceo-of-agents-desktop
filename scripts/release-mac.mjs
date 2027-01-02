// The fallback when GitHub has no free Mac: `npm run release:mac`, from a clean clone of the tag, on a maintainer's Mac
// with the certificate and the notary profile. The same checks as the release workflow, then the .dmg goes into a draft
// release; the workflow checks it again on a Mac (job check-mac), adds the Windows installer and publishes it. Node
// built-ins only.
//   --no-upload   stop after the checks, nothing is sent to GitHub (gh is not needed)
//   --yes         do not ask before the upload
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { REPO, parseReleaseArgs, preconditions, releasesOf } from './mac-fallback.mjs';
import { must, run } from './mac-signing.mjs';

const step = (cmd, ...args) => must(run, cmd, args, { stdio: 'inherit' });

/** Starts the app copied out of the .dmg, as a user would (quiet: it takes no focus). */
function smokeTest(dmg) {
  const temp = mkdtempSync(join(tmpdir(), 'coa-release-'));
  const volume = join(temp, 'volume');
  const app = join(temp, 'CEO of Agents.app');
  let mounted = false;
  try {
    step('hdiutil', 'attach', '-nobrowse', '-readonly', '-mountpoint', volume, dmg);
    mounted = true;
    step('ditto', join(volume, 'CEO of Agents.app'), app);
    step('hdiutil', 'detach', volume, '-force');
    mounted = false;
    step('node', 'scripts/ci/smoke-packaged.mjs', join(app, 'Contents', 'MacOS', 'Electron'));
  } finally {
    // Never a recursive delete with the image still mounted.
    if (!mounted || run('hdiutil', ['detach', volume, '-force']).code === 0) rmSync(temp, { recursive: true, force: true });
  }
}

async function confirm(question) {
  if (!process.stdin.isTTY) return false;
  const io = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await io.question(`${question} [y/N] `)).trim());
  } finally {
    io.close();
  }
}

async function main() {
  const { upload, yes } = parseReleaseArgs(process.argv.slice(2));
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const { tag } = preconditions({ upload, version });

  step('npm', 'ci');
  if (!existsSync('node_modules/electron/dist/Electron.app')) step('node', 'node_modules/electron/install.js');
  step('npm', 'run', 'check');
  step('npm', 'run', 'test:pages');
  step('npm', 'run', 'package:mac', '--', '--release');
  const dmg = join('out', `CEO-of-Agents-${version}.dmg`);
  renameSync(join('out', `CEO of Agents-${version}.dmg`), dmg);
  step('node', 'scripts/verify-mac-release.mjs', dmg, ...(upload ? ['--require-team'] : []));
  smokeTest(dmg);

  const hash = createHash('sha256').update(readFileSync(dmg)).digest('hex');
  console.log(`checked: ${dmg}\nsha256: ${hash}`);
  if (!upload) return console.log('--no-upload: nothing was sent to GitHub');
  if (!yes && !(await confirm(`Upload this .dmg to a draft release of ${tag} and publish it through the Release workflow?`))) {
    return console.log('nothing was sent to GitHub');
  }
  // Asked again: the checks above take a while.
  if (releasesOf(tag) === 'draft') step('gh', 'release', 'upload', tag, dmg, '--repo', REPO, '--clobber');
  else {
    step('gh', 'release', 'create', tag, dmg, '--repo', REPO, '--draft', '--verify-tag', '--title', `CEO of Agents ${version}`, '--generate-notes');
  }
  step('gh', 'workflow', 'run', 'release.yml', '--repo', REPO, '--ref', tag, '-f', 'publish=true', '-f', `mac_sha256=${hash}`);
  console.log(`the Release workflow publishes it once the Windows build passes: gh run list --repo ${REPO} --workflow release.yml`);
}

main().catch((e) => {
  console.error(`release:mac stopped: ${e.message}`);
  process.exit(1);
});
