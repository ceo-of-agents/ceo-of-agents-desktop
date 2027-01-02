import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { PICTURES_PROMPT } from '../../src/main/config';
import type { Runner, Spawner } from '../../src/main/system/exec';
import { run } from '../../src/main/system/exec';
import { RunGuard } from '../../src/main/org/run-guard';
import { BUNDLED_PLUGIN_ENV, initBundledPlugin } from '../../src/main/system/bundled-plugin';
import { BUNDLED_PYTHON_ENV, CHECK_CAP_MS, initBundledPython } from '../../src/main/system/bundled-python';
import { dialog } from 'electron';
import { fileUserAddonRecord } from '../../src/main/system/user-addon';
import { OWNERLESS_ANSWERS_DIR_AGE_MS, SetupManager, VIEW_FILE_PROMPT, editDenyRules, readRules, sweepAnswersDirs } from '../../src/main/setup/setup-manager';
import { SETUP_ORG_ID, type ExpressAnswers, type SetupAnswers, type SetupState } from '../../src/shared/setup';
import type { ClaudeStatus, OrgSummary } from '../../src/shared/types';
import type { AppEvent } from '../../src/shared/types';
import { FAKE_ORG, waitFor } from '../org/helpers';
import { t } from '../../src/shared/strings';
import { problemStep } from '../../src/renderer/create-org-run';
import { STEP_IDS } from '../../src/renderer/create-org-logic';
import { LOCAL_EMAIL, LOCAL_NAME } from '../../src/main/git/identity';

vi.mock('electron', () => ({ dialog: {}, app: {} }));

const PLUGIN = path.join(__dirname, '..', 'fixtures', 'setup-plugin');

let root: string;
let folder: string;
let events: AppEvent[];
let log: string;
let manager: SetupManager;
let spawns: number;

const answers = (): SetupAnswers => ({
  schema: 'setup-answers/1',
  language: { chat: 'en', files: 'en' },
  org: { purpose: 'personal', level: 'company', id: 'ME', name: 'Me' },
  ceo: { profile: 'technical' },
  about: { what: 'w', why: 'y', stage: 'setting up' },
  departments: [{ from: 'catalog', id: 'engineering' }],
  names: { cos: 'Ada', ceo: 'later', departments: { engineering: 'Max' } },
  gates: 'accept',
  models: { cos: 'opus', departments: 'opus' },
  remote: { hq: 'none' },
  attribution: 'default',
  enable_plugin: true,
});

/** `claude plugin list --json` answers with the fixture plugin; everything else (git) runs for real. */
const runner: Runner = (cmd, args, opts) => {
  if (args[0] === 'plugin') return Promise.resolve({ code: 0, stdout: JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version: '9.9.9', installPath: PLUGIN }]), stderr: '', error: null });
  return run(cmd, args, opts);
};

function make(over: { canStart?: () => string | null; claude?: string | null; status?: ClaudeStatus | null; delayMs?: number; addFromFolder?: (dir: string) => OrgSummary | null; runner?: Runner; userAddon?: ReturnType<typeof fileUserAddonRecord>; onSpawn?: () => void } = {}): SetupManager {
  const spawner: Spawner = (_c, a, opts) => {
    spawns++;
    over.onSpawn?.();
    return spawn(process.execPath, [FAKE_ORG, ...a], { ...opts, env: { ...process.env, FAKE_LOG: log, FAKE_REPLY: 'done', FAKE_DELAY_MS: String(over.delayMs ?? 0) } });
  };
  return new SetupManager({
    dataDir: path.join(root, 'data'),
    broker: { register: () => '{}', unregister: () => undefined, pending: () => [] } as never,
    serverScript: 's',
    nodePath: 'node',
    emit: (e) => events.push(e),
    claudePath: () => (over.claude === undefined ? 'claude' : over.claude),
    claudeStatus: () => over.status ?? null,
    canStart: over.canStart ?? (() => null),
    addFromFolder: over.addFromFolder ?? (() => null),
    runner: over.runner ?? runner,
    userAddon: over.userAddon,
    spawner,
  });
}

const states = () => events.filter((e): e is Extract<AppEvent, { type: 'setup-state' }> => e.type === 'setup-state');
const logged = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-setup-mgr-')));
  folder = path.join(root, 'new-org');
  fs.mkdirSync(folder);
  log = path.join(root, 'fake.log');
  events = [];
  spawns = 0;
  manager = make();
});
afterEach(async () => {
  await manager.shutdown();
  // On Windows the killed fake claude may hold its working folder for a moment (EBUSY): retry.
  try {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  } catch (e) {
    // A temp folder left behind on a Windows runner is harmless; elsewhere the failure stays.
    const code = (e as NodeJS.ErrnoException).code;
    if (process.platform !== 'win32' || (code !== 'EBUSY' && code !== 'EPERM')) throw e;
  }
});

describe('SetupManager', () => {
  it('refuses a missing folder and a non-empty one, listing what is inside', async () => {
    expect(await manager.start(answers(), path.join(root, 'nope'))).toEqual({ error: expect.stringContaining('does not exist') });
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'x');
    expect(await manager.start(answers(), folder)).toEqual({ error: expect.stringContaining('notes.txt') });
    expect(spawns).toBe(0);
  });

  it('an org creation waits until the Python checks decide, then refuses when no python3 works (Windows)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const silent: Runner = () => new Promise(() => undefined);
      initBundledPython({ env: { [BUNDLED_PYTHON_ENV]: 'C:\\py' }, resourcesPath: '', packaged: false }, silent, 'win32', async () => []);
      let reply: unknown = null;
      const started = manager.start(answers(), folder).then((r) => (reply = r));
      await vi.advanceTimersByTimeAsync(CHECK_CAP_MS - 1);
      expect(reply).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      await started;
      expect(reply).toEqual({ error: t('req.python.damaged') });
      expect(spawns).toBe(0);
    } finally {
      vi.useRealTimers();
      initBundledPython({ env: {}, resourcesPath: '', packaged: false }, run, 'win32');
    }
  });

  it('does not start when sessions may not start or claude is missing', async () => {
    expect(await make({ canStart: () => 'not signed in' }).start(answers(), folder)).toEqual({ error: 'not signed in' });
    expect(await make({ claude: null }).start(answers(), folder)).toHaveProperty('error');
  });

  it('data(): an installed but unsupported Claude Code is not reported as missing; a missing one is; signed out still reads', async () => {
    const range = '>=2.1.326 <2.2.0';
    const old = await make({ claude: null, status: { found: true, path: '/x/claude', version: '2.1.248', supported: false, range } }).data();
    expect(old).toHaveProperty('error');
    expect((old as { error: string }).error).toContain('2.1.248');
    expect((old as { error: string }).error).toContain('2.1.326 or newer');
    expect((old as { error: string }).error).not.toContain('not installed');
    const missing = await make({ claude: null, status: { found: false, path: null, version: null, supported: false, range } }).data();
    expect((missing as { error: string }).error).toContain('not installed');
    const signedOut = await make({ claude: null, status: { found: true, path: 'claude', version: '2.1.330', supported: true, range } }).data();
    expect(signedOut).not.toHaveProperty('error');
  });
  describe('data(): cause codes and the bundled fallback', () => {
    const list = (installPath?: string): Runner => (cmd, args, opts) => {
      if (args[0] === 'plugin') return Promise.resolve({ code: 0, stdout: installPath ? JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version: '9.9.9', installPath }]) : '[]', stderr: '', error: null });
      return run(cmd, args, opts);
    };
    const bundle = () => {
      const bundled = path.join(root, 'bundled-plugin');
      fs.cpSync(PLUGIN, bundled, { recursive: true });
      fs.mkdirSync(path.join(bundled, '.claude-plugin'), { recursive: true });
      fs.writeFileSync(path.join(bundled, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '0.28.0' }));
      process.env[BUNDLED_PLUGIN_ENV] = bundled;
      initBundledPlugin(null);
    };
    afterEach(() => {
      delete process.env[BUNDLED_PLUGIN_ENV];
      initBundledPlugin(null);
    });

    it("'claude' when Claude Code is missing or unsupported", async () => {
      const range = '>=2.1.326 <2.2.0';
      expect(await make({ claude: null, status: { found: false, path: null, version: null, supported: false, range } }).data()).toMatchObject({ code: 'claude' });
      expect(await make({ claude: null, status: { found: true, path: '/x/claude', version: '2.1.248', supported: false, range } }).data()).toMatchObject({ code: 'claude' });
    });
    it("'missing' when no copy exists anywhere", async () => {
      expect(await make({ runner: list() }).data()).toMatchObject({ code: 'missing', error: expect.any(String) });
    });
    it("'unreadable' when the only copy is broken", async () => {
      const broken = path.join(root, 'broken');
      fs.mkdirSync(broken);
      expect(await make({ runner: list(broken) }).data()).toMatchObject({ code: 'unreadable', error: expect.stringContaining(broken) });
    });
    it('falls back to the bundled copy when the installed one is unreadable', async () => {
      bundle();
      const broken = path.join(root, 'broken');
      fs.mkdirSync(broken);
      const r = await make({ runner: list(broken) }).data();
      expect(r).not.toHaveProperty('error');
      expect(r).toHaveProperty('catalog');
    });
    /** An installed copy of the fixture with its own manifest version, listed with that version. */
    const installedAt = (version: string): Runner => {
      const dir = path.join(root, `installed-${version}`);
      fs.cpSync(PLUGIN, dir, { recursive: true });
      fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
      fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
      return (cmd, args, opts) => {
        if (args[0] === 'plugin') return Promise.resolve({ code: 0, stdout: JSON.stringify([{ id: 'ceo-of-agents@ceo-of-agents', version, installPath: dir }]), stderr: '', error: null });
        return run(cmd, args, opts);
      };
    };
    it('a stale installed copy loses to a newer bundled copy', async () => {
      bundle();
      expect(await make({ runner: installedAt('0.1.0') }).data()).toMatchObject({ pluginVersion: '0.28.0' });
    });
    it('a newer installed copy, or an equal one, is read first', async () => {
      bundle();
      expect(await make({ runner: installedAt('0.30.0') }).data()).toMatchObject({ pluginVersion: '0.30.0' });
      expect(await make({ runner: installedAt('0.28.0') }).data()).toMatchObject({ pluginVersion: '0.28.0' });
    });
    it('a newer bundled copy that cannot be read falls back to the installed one', async () => {
      const bad = path.join(root, 'bad-bundle');
      fs.mkdirSync(path.join(bad, '.claude-plugin'), { recursive: true });
      fs.writeFileSync(path.join(bad, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '0.28.0' }));
      process.env[BUNDLED_PLUGIN_ENV] = bad;
      initBundledPlugin(null);
      expect(await make({ runner: installedAt('0.1.0') }).data()).toMatchObject({ pluginVersion: '0.1.0' });
    });
    describe('installPlugin()', () => {
      const recorder = (installResult: { code: number | null; stderr: string; error?: string | null }) => {
        const calls: string[] = [];
        const r: Runner = (_cmd, args) => {
          calls.push(args.join(' '));
          if (args.join(' ').startsWith('plugin marketplace list')) return Promise.resolve({ code: 0, stdout: '[{"name":"ceo-of-agents"}]', stderr: '', error: null });
          if (args[1] === 'install') return Promise.resolve({ code: installResult.code, stdout: '', stderr: installResult.stderr, error: installResult.error ?? null });
          return Promise.resolve({ code: 0, stdout: '', stderr: '', error: null });
        };
        return { r, calls };
      };
      it('installs for this user and shares one run between concurrent calls', async () => {
        const { r, calls } = recorder({ code: 0, stderr: '' });
        const m = make({ runner: r });
        const [a, b] = await Promise.all([m.installPlugin(), m.installPlugin()]);
        expect(a).toEqual({ ok: true });
        expect(b).toEqual({ ok: true });
        expect(calls.filter((c) => c.startsWith('plugin install'))).toEqual(['plugin install ceo-of-agents@ceo-of-agents --scope user']);
        await m.installPlugin();
        expect(calls.filter((c) => c.startsWith('plugin install'))).toHaveLength(2);
      });
      it('records an install the app made itself, only on success and only when no user-scope copy was listed', async () => {
        const listing = (entries: unknown[], installCode = 0): Runner => (_cmd, args) => {
          if (args.join(' ').startsWith('plugin marketplace list')) return Promise.resolve({ code: 0, stdout: '[{"name":"ceo-of-agents"}]', stderr: '', error: null });
          if (args.join(' ') === 'plugin list --json') return Promise.resolve({ code: 0, stdout: JSON.stringify(entries), stderr: '', error: null });
          return Promise.resolve({ code: installCode, stdout: '', stderr: installCode ? 'plugin not found' : '', error: null });
        };
        const mk = (name: string) => fileUserAddonRecord(path.join(root, name));
        const fresh = mk('fresh');
        expect(await make({ runner: listing([]), userAddon: fresh }).installPlugin()).toEqual({ ok: true });
        expect(fresh.has()).toBe(true);
        const existed = mk('existed');
        expect(await make({ runner: listing([{ id: 'ceo-of-agents@ceo-of-agents', scope: 'user', enabled: true, version: '1.0.0' }]), userAddon: existed }).installPlugin()).toEqual({ ok: true });
        expect(existed.has()).toBe(false);
        const failed = mk('failed');
        expect(await make({ runner: listing([], 1), userAddon: failed }).installPlugin()).toMatchObject({ ok: false });
        expect(failed.has()).toBe(false);
        const unreadable = mk('unreadable'); // the list could not be read: install, but never claim the copy
        expect(await make({ runner: recorder({ code: 0, stderr: '' }).r, userAddon: unreadable }).installPlugin()).toEqual({ ok: true });
        expect(unreadable.has()).toBe(false);
      });
      it('maps a no-connection failure to offline and another failure to not offline', async () => {
        const off = await make({ runner: recorder({ code: 1, stderr: 'getaddrinfo ENOTFOUND github.com' }).r }).installPlugin();
        expect(off).toMatchObject({ ok: false, offline: true, detail: expect.stringContaining('ENOTFOUND') });
        const other = await make({ runner: recorder({ code: 1, stderr: 'plugin not found' }).r }).installPlugin();
        expect(other).toMatchObject({ ok: false, offline: false, error: expect.any(String), detail: expect.stringContaining('plugin not found') });
      });
      it('says Claude Code is missing, and never throws', async () => {
        expect(await make({ claude: null }).installPlugin()).toMatchObject({ ok: false, offline: false, detail: null });
        const boom: Runner = () => Promise.reject(new Error('spawn failed'));
        expect(await make({ runner: boom }).installPlugin()).toMatchObject({ ok: false, offline: false });
      });
    });
    it("'unreadable' when the installed and the bundled copies are both broken", async () => {
      const broken = path.join(root, 'broken');
      const emptyBundle = path.join(root, 'empty-bundle');
      fs.mkdirSync(broken);
      fs.mkdirSync(path.join(emptyBundle, '.claude-plugin'), { recursive: true });
      fs.writeFileSync(path.join(emptyBundle, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '0.28.0' }));
      process.env[BUNDLED_PLUGIN_ENV] = emptyBundle;
      initBundledPlugin(null);
      expect(await make({ runner: list(broken) }).data()).toMatchObject({ code: 'unreadable' });
    });
  });

  it('writes the answers file (mode 600) and sends the init-fleet call as the first message', async () => {
    const r = await manager.start(answers(), folder);
    expect('runId' in r).toBe(true);
    const runId = (r as { runId: string }).runId;
    await waitFor(() => logged().includes('init-fleet'));
    const line = logged().split('\n').find((l) => l.includes('init-fleet')) as string;
    const text = JSON.parse(line).message.content as Array<{ text: string }> | string;
    const message = typeof text === 'string' ? text : text[0].text;
    const m = /^\/ceo-of-agents:init-fleet (\S+)$/.exec(message);
    expect(m).not.toBeNull();
    const file = (m as RegExpExecArray)[1];
    expect(path.basename(file)).toBe('answers.yaml');
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600); // Windows does not honor file modes
    expect(parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ schema: 'setup-answers/1', org: { id: 'ME' } });
    // The first message is the skill call: it is not in the thread the CEO sees.
    expect(manager.thread(runId)?.entries.some((e) => 'text' in e && String(e.text).includes('init-fleet'))).toBe(false);
    // The args carry the answers folder and the plugin folder.
    const args = JSON.parse((logged().split('\n').find((l) => l.startsWith('ARGS ')) as string).slice(5)) as string[];
    // Read access to the answers folder by a rule, not `--add-dir` (which would allow writes there too).
    expect(args).not.toContain('--add-dir');
    expect(args.join(' ')).not.toContain(PICTURES_PROMPT); // the setup chat shows no pictures
    expect(args.slice(args.indexOf('--allowedTools') + 1)).toEqual(expect.arrayContaining(readRules(path.dirname(file))));
    expect(readRules(path.dirname(file))[0]).toMatch(/^Read\(\/\/.*\/\*\*\)$/);
    expect(args[args.indexOf('--plugin-dir') + 1]).toBe(PLUGIN);
    expect((await manager.status(runId))?.answersFile).toBe(file);
  });

  it('keeps the answers file of a run in progress when another manager starts on the same temp folder', async () => {
    const r = await manager.start(answers(), folder);
    const file = (await manager.status((r as { runId: string }).runId))?.answersFile as string;
    // Older than the next start, without depending on the clock's resolution.
    const hourAgo = new Date(Date.now() - 3_600_000);
    fs.utimesSync(path.dirname(file), hourAgo, hourAgo);
    make();
    expect(fs.existsSync(file)).toBe(true);
    expect(path.basename(path.dirname(file)).startsWith(`coa-setup-${process.pid}-`)).toBe(true);
  });

  it('writes an express answers file as it is (mode express, only the given keys) and starts the same init-fleet call', async () => {
    const express: ExpressAnswers = {
      schema: 'setup-answers/1',
      mode: 'express',
      language: { chat: 'it' },
      org: { purpose: 'product', name: 'Acme Labs' },
      departments: 'suggested',
      models: { cos: 'sonnet', departments: 'opus' },
    };
    const r = await manager.start(express, folder);
    expect('runId' in r).toBe(true);
    await waitFor(() => logged().includes('init-fleet'));
    const line = logged().split('\n').find((l) => l.includes('init-fleet')) as string;
    const content = JSON.parse(line).message.content as Array<{ text: string }> | string;
    const message = typeof content === 'string' ? content : content[0].text;
    const m = /^\/ceo-of-agents:init-fleet (\S+)$/.exec(message);
    expect(m).not.toBeNull();
    const file = (m as RegExpExecArray)[1];
    // Nothing is filled in by the app: the plugin applies the defaults, so the file holds just what the person gave or edited.
    expect(parse(fs.readFileSync(file, 'utf8'))).toEqual({
      schema: 'setup-answers/1',
      mode: 'express',
      language: { chat: 'it' },
      org: { purpose: 'product', name: 'Acme Labs' },
      departments: 'suggested',
      models: { cos: 'sonnet', departments: 'opus' },
    });
  });
  it('an express file skips the holding policies check and still refuses a non-empty folder', async () => {
    fs.writeFileSync(path.join(folder, 'x.txt'), 'x');
    const r = await manager.start({ schema: 'setup-answers/1', mode: 'express', language: { chat: 'en' }, org: { purpose: 'job', name: 'Job' }, departments: [] }, folder);
    expect(r).toEqual({ error: expect.stringContaining('x.txt') });
    expect(spawns).toBe(0);
  });

  describe('notes folder of "I already have a system"', () => {
    const argsOf = () => JSON.parse((logged().split('\n').find((l) => l.startsWith('ARGS ')) as string).slice(5)) as string[];
    const pickDialog = (p: string | null) => {
      (dialog as unknown as { showOpenDialog: unknown }).showOpenDialog = async () => ({ canceled: p === null, filePaths: p === null ? [] : [p] });
    };

    it('adds only the picked folder with --add-dir, and refuses edits there', async () => {
      const notes = path.join(root, 'notes');
      fs.mkdirSync(notes);
      pickDialog(notes);
      expect(await manager.pickNotesFolder(null)).toEqual({ path: notes, ok: true });
      const r = await manager.start({ ...answers(), existing: { notes_path: notes } }, folder);
      expect('runId' in r).toBe(true);
      await waitFor(() => logged().includes('ARGS ') && logged().includes('init-fleet'));
      const args = argsOf();
      expect(args[args.indexOf('--add-dir') + 1]).toBe(notes);
      expect(args.filter((a) => a === '--add-dir')).toHaveLength(1);
      expect(args.slice(args.indexOf('--disallowedTools') + 1)).toEqual(expect.arrayContaining(editDenyRules(notes)));
      expect(editDenyRules(notes)[0]).toMatch(/^Edit\(\/\/.*\/\*\*\)$/);
      const file = (JSON.parse(logged().split('\n').find((l) => l.includes('init-fleet')) as string).message.content as string | Array<{ text: string }>);
      const text = typeof file === 'string' ? file : file[0].text;
      expect(parse(fs.readFileSync(text.split(' ')[1], 'utf8'))).toMatchObject({ existing: { notes_path: notes } });
    });

    it('adds nothing for a path that was not picked, for no notes folder, or for a fresh start', async () => {
      const notes = path.join(root, 'notes');
      fs.mkdirSync(notes);
      expect('runId' in (await manager.start({ ...answers(), existing: { notes_path: notes } }, folder))).toBe(true);
      await waitFor(() => logged().includes('ARGS '));
      expect(argsOf()).not.toContain('--add-dir');
    });

    it('reports a cancelled picker as null and an unreadable folder as not ok', async () => {
      pickDialog(null);
      expect(await manager.pickNotesFolder(null)).toBeNull();
      pickDialog(path.join(root, 'missing'));
      expect(await manager.pickNotesFolder(null)).toEqual({ path: path.join(root, 'missing'), ok: false });
    });
  });

  it('refuses a second start while one runs, and a concurrent one', async () => {
    const [a, b] = await Promise.all([manager.start(answers(), folder), manager.start(answers(), folder)]);
    expect([a, b].filter((x) => 'runId' in x)).toHaveLength(1);
    expect([a, b].find((x) => 'error' in x)).toEqual({ error: expect.stringContaining('Another org') });
    const other = path.join(root, 'other');
    fs.mkdirSync(other);
    expect(await manager.start(answers(), other)).toHaveProperty('error');
  });

  it('stop deletes the answers folder and the thread log, and frees the manager', async () => {
    const { runId } = (await manager.start(answers(), folder)) as { runId: string };
    const file = (await manager.status(runId))?.answersFile as string;
    await waitFor(() => logged().includes('init-fleet'));
    expect(fs.existsSync(file)).toBe(true);
    await manager.stop(runId);
    expect(fs.existsSync(path.dirname(file))).toBe(false);
    expect(await manager.status(runId)).toBeNull();
    expect(manager.thread(runId)).toBeNull();
    expect(states().at(-1)).toMatchObject({ runId, busy: false, exited: true });
    expect(await manager.start(answers(), folder)).toHaveProperty('runId');
  });

  it('detects the milestones from the folder when a turn ends and in status()', async () => {
    const { runId } = (await manager.start(answers(), folder)) as { runId: string };
    await waitFor(() => logged().includes('init-fleet'));
    expect((await manager.status(runId))?.facts).toMatchObject({ orgYaml: false, commit: null, orgName: null });
    // The wizard writes files and commits; the next turn end (or status()) sees them.
    fs.writeFileSync(path.join(folder, 'org.yaml'), 'org:\n  id: ME\n  name: Me\ncos:\n  display_name: Ada\n');
    fs.mkdirSync(path.join(folder, 'company'));
    fs.writeFileSync(path.join(folder, 'company', 'state.md'), '# s');
    const g = (...a: string[]) => run('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: folder });
    await g('init', '--quiet');
    await g('add', '-A');
    await g('commit', '--quiet', '-m', 'init');
    const s = (await manager.status(runId)) as SetupState;
    expect(s.facts).toMatchObject({ orgYaml: true, state: true, decisionRecord: false, orgName: 'Me', cosName: 'Ada' });
    expect(s.facts.commit).toMatch(/^[0-9a-f]{4,40}$/);
    // A message starts a new turn; when it ends the emitted state carries the new facts.
    events.length = 0;
    manager.send(runId, 'hello');
    await waitFor(() => states().some((e) => e.facts.orgYaml && e.facts.commit !== null && !e.busy));
  });

  it('never installs the plugin on its own: without it the run does not start', async () => {
    let installs = 0;
    const noPlugin: Runner = (cmd, args, opts) => {
      if (args[0] === 'plugin' && args[1] === 'install') installs++;
      if (args[0] === 'plugin') return Promise.resolve({ code: 0, stdout: '[]', stderr: '', error: null });
      return run(cmd, args, opts);
    };
    const r = await make({ runner: noPlugin }).start(answers(), folder);
    expect(r).toEqual({ error: expect.stringContaining('add-on is not installed') });
    expect(installs).toBe(0);
    expect(spawns).toBe(0);
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it('falls back to the plugin bundled with the app when none is installed (no hq exists yet), and prefers an installed one', async () => {
    const bundled = path.join(root, 'bundled-plugin');
    fs.cpSync(PLUGIN, bundled, { recursive: true });
    fs.mkdirSync(path.join(bundled, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(bundled, '.claude-plugin', 'plugin.json'), JSON.stringify({ version: '0.28.0' }));
    process.env[BUNDLED_PLUGIN_ENV] = bundled;
    initBundledPlugin(null);
    try {
      let installs = 0;
      const none: Runner = (cmd, args, opts) => {
        if (args[0] === 'plugin' && args[1] === 'install') installs++;
        if (args[0] === 'plugin') return Promise.resolve({ code: 0, stdout: '[]', stderr: '', error: null });
        return run(cmd, args, opts);
      };
      const m = make({ runner: none });
      expect(await m.data()).not.toHaveProperty('error');
      const r = await m.start(answers(), folder);
      expect('runId' in r).toBe(true);
      await waitFor(() => logged().includes('ARGS '));
      const args = JSON.parse((logged().split('\n').find((l) => l.startsWith('ARGS ')) as string).slice(5)) as string[];
      expect(args[args.indexOf('--plugin-dir') + 1]).toBe(bundled);
      expect(installs).toBe(0);
      await m.shutdown();
      // an installed copy is kept over the bundled one
      fs.rmSync(log, { force: true });
      const second = path.join(root, 'second');
      fs.mkdirSync(second);
      const r2 = await make().start(answers(), second);
      expect('runId' in r2).toBe(true);
      await waitFor(() => logged().includes('ARGS '));
      const args2 = JSON.parse((logged().split('\n').find((l) => l.startsWith('ARGS ')) as string).slice(5)) as string[];
      expect(args2[args2.indexOf('--plugin-dir') + 1]).toBe(PLUGIN);
    } finally {
      delete process.env[BUNDLED_PLUGIN_ENV];
      initBundledPlugin(null);
    }
  });

  it('refuses a symlinked folder, and a symlinked .claude', async () => {
    const link = path.join(root, 'link');
    fs.symlinkSync(folder, link);
    expect(await manager.start(answers(), link)).toEqual({ error: expect.stringContaining('link') });
    const other = path.join(root, 'other');
    fs.mkdirSync(other);
    fs.symlinkSync(folder, path.join(other, '.claude'));
    expect(await manager.start(answers(), other)).toEqual({ error: expect.stringContaining('link') });
    expect(spawns).toBe(0);
  });

  it('refuses a policies repo path that is the picked folder, inside it, or an existing folder with content', async () => {
    const holding = (p: string): SetupAnswers => ({ ...answers(), org: { purpose: 'company', level: 'holding', id: 'H', name: 'H' }, policies_repo: { path: p, remote: 'none' } });
    expect(await manager.start(holding(folder), folder)).toEqual({ error: expect.stringContaining('policies repo') });
    expect(await manager.start(holding(path.join(folder, 'policies')), folder)).toEqual({ error: expect.stringContaining('policies repo') });
    const full = path.join(root, 'full');
    fs.mkdirSync(full);
    fs.writeFileSync(path.join(full, 'a.txt'), 'x');
    expect(await manager.start(holding(full), folder)).toEqual({ error: expect.stringContaining('already has content') });
    expect(spawns).toBe(0);
    // A new path, or an empty existing folder next to it, is fine.
    const empty = path.join(root, 'empty-policies');
    fs.mkdirSync(empty);
    expect(await manager.start(holding(empty), folder)).toHaveProperty('runId');
  });

  it('finish deletes the answers file and adds the org from its folder', async () => {
    const added: string[] = [];
    const m = make({ addFromFolder: (dir) => (added.push(dir), null) });
    try {
      const { runId } = (await m.start(answers(), folder)) as { runId: string };
      const file = (await m.status(runId))?.answersFile as string;
      expect(fs.existsSync(file)).toBe(true);
      await m.finish(runId);
      expect(added).toEqual([folder]);
      expect(fs.existsSync(path.dirname(file))).toBe(false);
      expect(await m.status(runId)).toBeNull();
    } finally {
      await m.shutdown();
    }
  });

  it('a turn Claude Code started on its own is in the quit guard too, and an open card of the wizard keeps it there', async () => {
    const m = make();
    try {
      const { runId } = (await m.start(answers(), folder)) as { runId: string };
      await waitFor(() => !!m.thread(runId)?.entries.some((e) => e.kind === 'assistant') && m.runningItems().length === 0);
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const s = (m as any).current.thread.session;
      s.handleEvents([{ kind: 'init', sessionId: 'sid-1', model: null, mcpFailed: [], mcpServers: [], capabilities: [] }]);
      expect(m.runningItems()).toMatchObject([{ orgId: SETUP_ORG_ID, kind: 'cos-turn', startedAt: s.turnOpenedAt.toISOString() }]);
      s.handleEvents([{ kind: 'result', isError: false, text: '', sessionId: 'sid-1', numTurns: 1, contextTokens: null }]);
      expect(m.runningItems()).toEqual([]);
      expect(s.o.waitsForUser()).toBe(false);
      (m as any).d.broker.pending = () => [{}];
      expect(s.o.waitsForUser()).toBe(true);
      /* eslint-enable @typescript-eslint/no-explicit-any */
    } finally {
      await m.shutdown();
    }
  });

  it('the setup org is in the quit guard while the wizard replies, and a forced stop ends it', async () => {
    const m = make({ delayMs: 400 });
    const stopped: string[] = [];
    const guard = new RunGuard({
      items: (scope) => (scope === 'all' ? m.runningItems() : []),
      ask: async () => 'stop',
      forceStop: async (orgId) => {
        stopped.push(orgId);
        if (orgId === SETUP_ORG_ID) await m.shutdown();
      },
      notePending: () => undefined,
    });
    try {
      expect(m.runningItems()).toEqual([]);
      const { runId } = (await m.start(answers(), folder)) as { runId: string };
      await waitFor(() => m.runningItems().length === 1);
      expect(m.runningItems()[0]).toMatchObject({ orgId: SETUP_ORG_ID, kind: 'cos-turn' });
      expect(guard.hasItems('all')).toBe(true);
      let ran = false;
      expect(await guard.run('all', 'Quit', () => void (ran = true))).toBe('done');
      expect(stopped).toEqual([SETUP_ORG_ID]);
      expect(ran).toBe(true);
      expect(m.runningItems()).toEqual([]);
      expect(await m.status(runId)).toBeNull();
    } finally {
      await m.shutdown();
    }
  });
});

describe('a computer with no git identity', () => {
  let global: string;
  const local = (dir: string, key: string) => spawnSync('git', ['-C', dir, 'config', '--local', key], { encoding: 'utf8' }).stdout.trim();
  const holding = (p: string): SetupAnswers => ({ ...answers(), org: { purpose: 'company', level: 'holding', id: 'H', name: 'H' }, policies_repo: { path: p, remote: 'none' } });

  beforeEach(() => {
    global = path.join(root, 'gitconfig');
    fs.writeFileSync(global, '');
    vi.stubEnv('GIT_CONFIG_GLOBAL', global);
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    vi.stubEnv('EMAIL', '');
  });
  afterEach(() => vi.unstubAllEnvs());

  it('has the repository and the identity before the wizard process starts, and the folder still reads as untouched', async () => {
    const seen: string[] = [];
    const m = make({ onSpawn: () => seen.push(local(folder, 'user.name'), local(folder, 'user.email')) });
    try {
      const { runId } = (await m.start(answers(), folder)) as { runId: string };
      await waitFor(() => seen.length > 0);
      expect(seen.slice(0, 2)).toEqual([LOCAL_NAME, LOCAL_EMAIL]);
      const facts = (await m.status(runId))!.facts;
      expect(facts.commit).toBeNull();
      expect([facts.orgYaml, facts.state, facts.settings]).toEqual([false, false, false]);
      expect(fs.readFileSync(global, 'utf8')).toBe('');
    } finally {
      await m.shutdown();
    }
  });

  it('runs no git init when the computer has an identity', async () => {
    fs.writeFileSync(global, '[user]\n\tname = Ann\n\temail = ann@example.com\n');
    expect(await manager.start(answers(), folder)).toHaveProperty('runId');
    expect(fs.existsSync(path.join(folder, '.git'))).toBe(false);
  });

  it('a refused start leaves the folder untouched', async () => {
    const noPlugin: Runner = (cmd, args, opts) => (args[0] === 'plugin' ? Promise.resolve({ code: 0, stdout: '[]', stderr: '', error: null }) : run(cmd, args, opts));
    expect(await make({ canStart: () => 'not signed in' }).start(answers(), folder)).toHaveProperty('error');
    expect(await make({ runner: noPlugin }).start(answers(), folder)).toHaveProperty('error');
    expect(await manager.start(holding(path.join(folder, 'policies')), folder)).toHaveProperty('error');
    expect(fs.readdirSync(folder)).toEqual([]);
  });

  it('covers the policies repo of a holding, and a retry passes', async () => {
    const policies = path.join(root, 'new policies', 'repo');
    const first = (await manager.start(holding(policies), folder)) as { runId: string };
    expect(local(policies, 'user.name')).toBe(LOCAL_NAME);
    expect(local(policies, 'user.email')).toBe(LOCAL_EMAIL);
    await manager.stop(first.runId);
    expect(await manager.start(holding(policies), folder)).toHaveProperty('runId');
  });
});

describe('sweepAnswersDirs', () => {
  const mk = (name: string, files: string[], ageMs: number): string => {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    for (const f of files) fs.writeFileSync(path.join(dir, f), 'x');
    const when = new Date(Date.now() - ageMs);
    fs.utimesSync(dir, when, when);
    return dir;
  };
  const HOUR = 3_600_000;
  /** The pid of a process that has exited. */
  const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;

  it('removes old leftover answers folders only: exact name shape, only answers.yaml, older than the start', () => {
    const dead = deadPid();
    const old = mk(`coa-setup-${dead}-aB3dE9`, ['answers.yaml'], HOUR);
    const withOther = mk(`coa-setup-${dead}-aB3dE8`, ['answers.yaml', 'notes.txt'], HOUR);
    const fresh = mk(`coa-setup-${dead}-aB3dE7`, ['answers.yaml'], -60_000);
    const otherName = mk('coa-setup-mgr-aB3dE9', ['answers.yaml'], 48 * HOUR);
    const unrelated = mk('something-else', ['answers.yaml'], 48 * HOUR);
    expect(sweepAnswersDirs(root, Date.now())).toBe(1);
    expect(fs.existsSync(old)).toBe(false);
    for (const kept of [withOther, fresh, otherName, unrelated]) expect(fs.existsSync(kept)).toBe(true);
  });
  it('keeps the folder of a process that is alive, however old, and removes the one of a process that is gone', () => {
    const live = mk(`coa-setup-${process.pid}-aB3dE9`, ['answers.yaml'], 48 * HOUR);
    const dead = mk(`coa-setup-${deadPid()}-aB3dE9`, ['answers.yaml'], 48 * HOUR);
    expect(sweepAnswersDirs(root, Date.now())).toBe(1);
    expect(fs.existsSync(live)).toBe(true);
    expect(fs.existsSync(dead)).toBe(false);
  });
  it('removes a folder with no owner in its name only after a day', () => {
    const recent = mk('coa-setup-aB3dE9', ['answers.yaml'], HOUR);
    const abandoned = mk('coa-setup-aB3dE8', ['answers.yaml'], OWNERLESS_ANSWERS_DIR_AGE_MS + HOUR);
    expect(sweepAnswersDirs(root, Date.now())).toBe(1);
    expect(fs.existsSync(recent)).toBe(true);
    expect(fs.existsSync(abandoned)).toBe(false);
  });
  it('never throws for a missing temp folder', () => {
    expect(sweepAnswersDirs(path.join(root, 'nope'), Date.now())).toBe(0);
  });
});

describe('a setup that stops on a full context', () => {
  it('says so in plain words and keeps the raw text apart', async () => {
    process.env.FAKE_FULL = JSON.stringify({ on: 'init-fleet', form: 'both' });
    try {
      await manager.start(answers(), folder);
      await vi.waitFor(() => expect(states().at(-1)?.error).toBeTruthy(), { timeout: 10_000 });
      expect(states().at(-1)?.error).toBe(t('setup.contextFull'));
      expect(states().at(-1)?.errorDetail).toContain('Autocompact is thrashing');
    } finally {
      delete process.env.FAKE_FULL;
    }
  });
});

describe('a setup that needs a newer Claude Code', () => {
  it.each([
    ['with the version', 'API Error: 400 Claude Code 2.1.354 does not support this model; version 2.1.400 or newer is required', () => t('setup.needsUpdate.version', { required: '2.1.400' })],
    ['with the error code alone', 'API Error: 400 {"type":"error","error":{"details":{"error_code":"claude_code_version_too_old"}}}', () => t('setup.needsUpdate')],
  ])('%s: the wizard\'s own words, with a retry open', async (_form, text, expected) => {
    process.env.FAKE_TOO_OLD = text;
    try {
      await manager.start(answers(), folder);
      await vi.waitFor(() => expect(states().at(-1)?.error).toBeTruthy(), { timeout: 10_000 });
      const state = states().at(-1)!;
      expect(state.error).toBe(expected());
      expect(state.error).not.toContain('choose another model');
      expect(state.errorDetail).toBeUndefined();
      expect(state.needsClaudeUpdate).toBe(true);
      expect([state.facts.orgYaml, state.facts.commit]).toEqual([false, null]);
      expect(problemStep(state.error!, STEP_IDS)).toBeNull();
    } finally {
      delete process.env.FAKE_TOO_OLD;
    }
  });
});

describe('a folder that holds only a .DS_Store', () => {
  const viewFile = () => path.join(folder, '.DS_Store');
  beforeEach(() => fs.writeFileSync(viewFile(), 'view'));

  it('starts, tells the run it is not content, keeps it out of git and leaves it there', async () => {
    const args: string[][] = [];
    const m = new SetupManager({
      dataDir: path.join(root, 'data'),
      broker: { register: () => '{}', unregister: () => undefined, pending: () => [] } as never,
      serverScript: 's',
      nodePath: 'node',
      emit: (e) => events.push(e),
      claudePath: () => 'claude',
      canStart: () => null,
      addFromFolder: () => null,
      runner,
      spawner: (_c, a, opts) => {
        args.push(a);
        return spawn(process.execPath, [FAKE_ORG, ...a], { ...opts, env: { ...process.env, FAKE_LOG: log, FAKE_REPLY: 'done' } });
      },
    });
    try {
      expect(await m.start(answers(), folder)).toHaveProperty('runId');
      await waitFor(() => args.length > 0);
      expect(args[0][args[0].indexOf('--append-system-prompt') + 1]).toContain(VIEW_FILE_PROMPT);
      expect(spawnSync('git', ['-C', folder, 'check-ignore', '.DS_Store', '.claude/.DS_Store'], { encoding: 'utf8' }).stdout).toBe('.DS_Store\n.claude/.DS_Store\n');
      expect(fs.readFileSync(viewFile(), 'utf8')).toBe('view');
      expect(fs.existsSync(path.join(folder, '.gitignore'))).toBe(false);
    } finally {
      await m.shutdown();
    }
  });
});

describe('Try again', () => {
  const leftovers = () => fs.readdirSync(root).filter((n) => n.startsWith(`${path.basename(folder)} (`));
  const failedRun = async () => {
    const r = (await manager.start(answers(), folder)) as { runId: string };
    fs.writeFileSync(path.join(folder, 'org.yaml'), 'half');
    return r.runId;
  };

  it('moves what the failed run left next to the folder and starts again in it', async () => {
    const runId = await failedRun();
    const r = await manager.retry(runId, answers());
    expect(r).toHaveProperty('runId');
    expect(r.movedTo).toEqual([path.join(root, leftovers()[0])]);
    expect(fs.readFileSync(path.join(r.movedTo[0], 'org.yaml'), 'utf8')).toBe('half');
    expect(fs.existsSync(path.join(folder, 'org.yaml'))).toBe(false);
  });

  it('when the files cannot be moved it says so, moves nothing and can be tried again', async () => {
    const runId = await failedRun();
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('EBUSY');
    });
    expect(await manager.retry(runId, answers())).toEqual({ error: t('setup.err.moveAside'), aboutFolder: true, movedTo: [] });
    expect(fs.readFileSync(path.join(folder, 'org.yaml'), 'utf8')).toBe('half');
    expect(leftovers()).toEqual([]);
    spy.mockRestore();
    expect(await manager.retry(runId, answers())).toHaveProperty('runId');
  });

  it('stops nothing while sessions may not start, and knows only its own run', async () => {
    let blocked: string | null = null;
    const m = make({ canStart: () => blocked });
    const { runId } = (await m.start(answers(), folder)) as { runId: string };
    fs.writeFileSync(path.join(folder, 'org.yaml'), 'half');
    blocked = 'not signed in';
    expect(await m.retry(runId, answers())).toEqual({ error: 'not signed in', movedTo: [] });
    expect(fs.existsSync(path.join(folder, 'org.yaml'))).toBe(true);
    expect(await m.retry('other', answers())).toEqual({ error: t('setup.err.noRun'), movedTo: [] });
    await m.shutdown();
  });
});

describe('Try again, stopped or asked from the folder step', () => {
  const half = () => fs.writeFileSync(path.join(folder, 'org.yaml'), 'half');
  const failedRun = async () => {
    const { runId } = (await manager.start(answers(), folder)) as { runId: string };
    half();
    return runId;
  };

  it('a stop while it stops the old run cancels it: nothing moves and nothing starts', async () => {
    const runId = await failedRun();
    const trying = manager.retry(runId, answers());
    await manager.stop(runId);
    expect(await trying).toEqual({ cancelled: true, movedTo: [] });
    expect(fs.existsSync(path.join(folder, 'org.yaml'))).toBe(true);
    expect(await manager.retry(runId, answers())).toHaveProperty('runId');
  });

  it('a stop while the new run is being made keeps it from starting', async () => {
    let stopNow: string | null = null;
    const m = make({
      runner: (cmd, args, opts) => {
        if (stopNow && args[0] === 'plugin') void m.stop(stopNow);
        return runner(cmd, args, opts);
      },
    });
    const { runId } = (await m.start(answers(), folder)) as { runId: string };
    half();
    stopNow = runId;
    const r = await m.retry(runId, answers());
    expect(r).toMatchObject({ cancelled: true });
    expect(r.movedTo).toHaveLength(1);
    expect(m.runningItems()).toEqual([]);
    stopNow = null;
    expect(await m.start(answers(), folder)).toHaveProperty('runId');
    await m.shutdown();
  });

  it('a stop for the old run after the new one started stops the new one', async () => {
    const runId = await failedRun();
    const r = (await manager.retry(runId, answers())) as { runId: string };
    await manager.stop(runId);
    expect(await manager.status(r.runId)).toBeNull();
  });

  it('a refused start in the folder of a stopped run offers it, and only there', async () => {
    const runId = await failedRun();
    await manager.stop(runId);
    expect(await manager.start(answers(), folder)).toMatchObject({ retry: { runId, usable: true } });
    const other = path.join(root, 'other');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'mine'), 'x');
    expect(await manager.start(answers(), other)).not.toHaveProperty('retry');
    const again = (await manager.retry(runId, answers())) as { runId: string; movedTo: string[] };
    expect(again.movedTo).toHaveLength(1);
  });

  it('offers nothing in the folder of a finished run', async () => {
    const runId = await failedRun();
    await manager.finish(runId);
    expect(await manager.start(answers(), folder)).not.toHaveProperty('retry');
  });

  it('moves what a holding left in the policies folder, where a .DS_Store stays and blocks nothing', async () => {
    const policies = path.join(root, 'policies');
    fs.mkdirSync(policies);
    fs.writeFileSync(path.join(policies, '.DS_Store'), 'view');
    const holding: SetupAnswers = { ...answers(), org: { purpose: 'company', level: 'holding', id: 'H', name: 'H' }, policies_repo: { path: policies, remote: 'none' } };
    const first = (await manager.start(holding, folder)) as { runId: string };
    expect(first).toHaveProperty('runId');
    expect(spawnSync('git', ['-C', policies, 'check-ignore', '.DS_Store'], { encoding: 'utf8' }).stdout).toBe('.DS_Store\n');
    fs.writeFileSync(path.join(policies, 'policy.yaml'), 'half');
    const r = await manager.retry(first.runId, holding);
    expect(r).toHaveProperty('runId');
    expect(r.movedTo.map((d) => fs.existsSync(path.join(d, 'policy.yaml')))).toContain(true);
    expect(fs.existsSync(path.join(policies, 'policy.yaml'))).toBe(false);
    expect(fs.readFileSync(path.join(policies, '.DS_Store'), 'utf8')).toBe('view');
  });
});

describe('installOrgPlugin', () => {
  it('installs into the run\'s own folder at project scope and reads the facts again; a failure can be retried', async () => {
    const calls: Array<{ args: string[]; cwd?: string }> = [];
    let fail = true;
    const m = make({
      runner: (cmd, args, opts) => {
        if (args[1] === 'marketplace') return Promise.resolve({ code: 0, stdout: '[{"name":"ceo-of-agents"}]', stderr: '', error: null });
        if (args[1] === 'install') {
          calls.push({ args, cwd: opts?.cwd });
          if (fail) return Promise.resolve({ code: 1, stdout: '', stderr: 'boom', error: null });
          fs.mkdirSync(path.join(folder, '.claude'), { recursive: true });
          fs.writeFileSync(path.join(folder, '.claude', 'settings.json'), '{"enabledPlugins":{"ceo-of-agents@ceo-of-agents":true}}');
          return Promise.resolve({ code: 0, stdout: '', stderr: '', error: null });
        }
        return runner(cmd, args, opts);
      },
    });
    try {
      const { runId } = (await m.start(answers(), folder)) as { runId: string };
      expect(await m.installOrgPlugin(runId)).toMatchObject({ ok: false, error: expect.stringContaining('boom') });
      fail = false;
      expect(await m.installOrgPlugin(runId)).toEqual({ ok: true });
      expect(calls[1]).toEqual({ args: ['plugin', 'install', 'ceo-of-agents@ceo-of-agents', '--scope', 'project'], cwd: folder });
      expect(states().at(-1)?.facts.pluginEnabled).toBe(true);
      expect(await m.installOrgPlugin('other')).toMatchObject({ ok: false, error: t('setup.err.noRun') });
    } finally {
      await m.shutdown();
    }
  });
});
