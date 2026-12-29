// The cards of an org follow its files: on a change, after the watcher was lost, and after an event nobody sent.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrgManager } from '../../src/main/org/org-manager';
import type { AppEvent } from '../../src/shared/types';
import { fakeWatch, watchError } from '../hq/watch-helpers';

let root: string;
let hq: string;
let events: AppEvent[];
let lines: string[];
let manager: OrgManager;
let id: string;
let fake: ReturnType<typeof fakeWatch>;

const write = (file: string, text: string) => fs.writeFileSync(path.join(hq, file), text);
const queue = (context: string) => write('company/decision-queue.md', `## X-D1: Which one?\n### Context\n${context}\n`);
const todo = (text: string) => write('company/state.md', `## Waiting on the CEO\n- X-A1 [normal] {ok}: **${text}**: do it (since 2027-03-01)\n- X-D1 [normal] {decide}: **Pick**: choose (since 2027-03-01)\n`);
const types = () => events.map((e) => e.type);
const sent = () => JSON.stringify(events.filter((e) => e.type === 'org-view').map((e) => e.view.waiting));
const newManager = () => new OrgManager({ dataDir: path.join(root, 'data'), settings: {} as never, broker: {} as never, serverScript: 's', nodePath: 'node', emit: (e) => events.push(e), log: (l) => lines.push(l) });
const quiet = (m: OrgManager) => {
  // They start processes.
  vi.spyOn(m, 'refreshPrereqs').mockResolvedValue({} as never);
  vi.spyOn(m, 'refreshHealth').mockResolvedValue(null);
};

beforeEach(() => {
  vi.useFakeTimers();
  fake = fakeWatch();
  vi.spyOn(fs, 'watch').mockImplementation(fake.watch as never);
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-refresh-')));
  hq = path.join(root, 'hq');
  fs.mkdirSync(path.join(hq, 'company'), { recursive: true });
  write('CLAUDE.md', '# t\n');
  write('org.yaml', 'org: {id: X, name: X}\ndepartments: []\n');
  todo('First');
  queue('old context');
  events = [];
  lines = [];
  manager = newManager();
  quiet(manager);
  id = manager.addFromFolder(hq)!.id;
  manager.registry.setActive(id);
  events.length = 0;
});
afterEach(async () => {
  await manager.shutdown();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const change = (event: string, file: string | null) => {
  fake.last().change(event, file);
  vi.advanceTimersByTime(200);
};

describe('the cards of an org', () => {
  it('are sent again when the decision queue changes', () => {
    queue('new context');
    change('change', 'company/decision-queue.md');
    expect(sent()).toContain('new context');
  });

  it('are sent even when reading all the orgs throws', () => {
    vi.spyOn(manager, 'summaries').mockImplementation(() => {
      throw new Error('boom');
    });
    todo('Second');
    change('change', 'company/state.md');
    expect(sent()).toContain('Second');
  });

  it('refreshes everything once when anything may have changed', () => {
    todo('Second');
    change('rename', 'company');
    expect(types().sort()).toEqual(['chapters', 'org-chart', 'org-view', 'orgs', 'scheduled', 'skills', 'streams']);
    expect(sent()).toContain('Second');
  });

  it('follow the files again after the watcher failed', () => {
    fake.last().error(watchError('EMFILE'));
    todo('Second');
    vi.advanceTimersByTime(1200);
    expect(sent()).toContain('Second');
    expect(lines).toEqual([`org ${id}: file watcher failed (EMFILE), retrying`]);
  });

  it('are corrected when an event was missed, and left alone when nothing changed', () => {
    manager.view(id);
    manager.refreshActiveView();
    expect(types()).toEqual(['streams']);
    events.length = 0;
    todo('Second');
    manager.refreshActiveView();
    expect(types()).toEqual(['streams', 'org-view', 'orgs']);
    expect(sent()).toContain('Second');
    events.length = 0;
    manager.refreshActiveView();
    expect(types()).toEqual(['streams']);
  });

  it('ask for the streams again, whose lost events change nothing in the view', () => {
    manager.view(id);
    manager.refreshActiveView();
    expect(events).toEqual([{ type: 'streams', orgId: id }]);
  });

  it('are watched once a folder that was missing at start appears', () => {
    fake.state.fail = watchError('ENOENT');
    const later = newManager();
    quiet(later);
    fs.renameSync(hq, `${hq}-away`);
    (later as unknown as { watch(org: string): void }).watch(id);
    fake.state.fail = null;
    fs.renameSync(`${hq}-away`, hq);
    events.length = 0;
    vi.advanceTimersByTime(1200);
    expect(types()).toContain('org-view');
    return later.shutdown();
  });

  it('never throws from a refresh, and logs a failure once, without its message', () => {
    vi.spyOn(manager as unknown as { buildView(org: string): unknown }, 'buildView').mockImplementation(() => {
      throw new Error('SECRET');
    });
    manager.refreshActiveView();
    manager.refreshActiveView();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('view refresh failed (Error)');
    expect(lines[0]).not.toContain('SECRET');
  });
});
