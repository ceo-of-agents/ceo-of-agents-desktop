// The checks of `npm run release:mac` (scripts/release-mac.mjs): what must be true before anything is built or uploaded.
// Node built-ins only: it runs before `npm ci`.
import { preflight, run } from './mac-signing.mjs';

export const REPO = 'ceo-of-agents/ceo-of-agents-desktop';

export function parseReleaseArgs(argv) {
  const unknown = argv.filter((a) => a !== '--no-upload' && a !== '--yes');
  if (unknown.length) throw new Error(`unknown option: ${unknown.join(' ')} (known: --no-upload, --yes)`);
  return { upload: !argv.includes('--no-upload'), yes: argv.includes('--yes') };
}

/** True for the URLs of the official repository on github.com (https or ssh). */
export const isOfficialRemote = (url) =>
  new RegExp(`^(https://github\\.com/|git@github\\.com:|ssh://git@github\\.com/)${REPO}(\\.git)?/?$`, 'i').test(url.trim());

/** The commit of `tag` in `git ls-remote --tags` output: the peeled one of an annotated tag, else the ref's own. */
export function remoteTagCommit(output, tag) {
  const refs = new Map(output.split('\n').map((l) => l.trim().split(/\s+/).reverse()));
  return refs.get(`refs/tags/${tag}^{}`) ?? refs.get(`refs/tags/${tag}`) ?? null;
}

/**
 * From the `draft` value of every release of the tag, one per line: 'none' or 'draft'. Refuses a published release, and
 * several drafts.
 */
export function releaseState(output, tag) {
  const drafts = output.split('\n').map((l) => l.trim()).filter(Boolean);
  if (drafts.includes('false')) throw new Error(`a published release of ${tag} exists already: nothing to do`);
  if (drafts.length > 1) throw new Error(`several draft releases of ${tag}: delete all but one on GitHub, then run again`);
  return drafts.length ? 'draft' : 'none';
}

function read(runner, cmd, args, failure) {
  const r = runner(cmd, args);
  if (r.code !== 0) throw new Error(failure ?? `${cmd} ${args.join(' ')} failed${r.stderr ? `: ${r.stderr.trim()}` : ''}`);
  return r.stdout.trim();
}

/** The releases of the tag, drafts too (they are listed only to who may write). */
export function releasesOf(tag, runner = run) {
  const filter = `.[] | select(.tag_name == "${tag}") | .draft`;
  return releaseState(read(runner, 'gh', ['api', '--paginate', `repos/${REPO}/releases?per_page=100`, '--jq', filter]), tag);
}

/** Every precondition, in order; the first that fails throws. `upload: false` needs no gh. */
export function preconditions({ upload = true, version, platform = process.platform, arch = process.arch, env = process.env, runner = run }) {
  if (platform !== 'darwin' || arch !== 'arm64') throw new Error('this runs on a Mac with Apple Silicon only');
  const tag = `v${version}`;
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`the version in package.json is not X.Y.Z: ${version}`);
  const git = (...args) => read(runner, 'git', args);
  if (!git('tag', '--points-at', 'HEAD').split('\n').includes(tag)) {
    throw new Error(`HEAD is not the tag ${tag} (package.json says ${version}): git clone --branch ${tag} --depth 1 https://github.com/${REPO}.git`);
  }
  if (git('status', '--porcelain')) throw new Error('the working tree is not clean: use a fresh clone of the tag');
  if (!isOfficialRemote(git('remote', 'get-url', 'origin'))) throw new Error(`origin is not github.com/${REPO}`);
  const head = git('rev-parse', 'HEAD');
  const remote = remoteTagCommit(git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`), tag);
  if (remote !== head) throw new Error(`the tag ${tag} here is not the one on origin (${remote ?? 'not there'})`);
  if (upload) {
    read(runner, 'gh', ['--version'], 'gh is not installed (https://cli.github.com)');
    read(runner, 'gh', ['auth', 'status', '--hostname', 'github.com'], 'gh is not signed in: gh auth login');
    releasesOf(tag, runner);
  }
  // The certificate and the notary profile; this contacts Apple.
  const signing = preflight({ release: true, env, runner });
  return { tag, signing };
}
