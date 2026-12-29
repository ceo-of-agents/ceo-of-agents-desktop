import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrgManager } from '../../src/main/org/org-manager';
import { QuitCoordinator } from '../../src/main/quit';
import type { AppEvent } from '../../src/shared/types';
import { diary, index, openRow, page, tempHq, type Hq } from './hq';

let h: Hq;
let events: AppEvent[];
const make = () => new OrgManager({ dataDir: path.join(h.tmp, 'data'), settings: { streamsIntroDismissed: () => false } as never, broker: {} as never, serverScript: 's', nodePath: 'node', emit: (e) => void events.push(e) });

beforeEach(() => {
  h = tempHq();
  events = [];
  h.put('CLAUDE.md', '# t\n');
  h.put('org.yaml', 'org: {id: ACME, name: Lumen Bakery}\n');
  h.put('streams/README.md', index([openRow('Spring menu', 'spring-menu')]));
  h.put('streams/spring-menu/stream.md', page('Spring menu'));
  h.put('streams/spring-menu/events.md', diary('Spring menu'));
});
afterEach(() => h.remove());

describe('streams of an org', () => {
  it('lists, shows and closes, and says so', () => {
    const m = make();
    const id = m.registry.add(h.hq).id;
    expect(m.getStreams(id)).toMatchObject({ state: 'ready', readOnly: false, dismissed: false, find: { status: 'none' }, open: [{ slug: 'spring-menu' }] });
    expect(m.getStream(id, 'spring-menu')).toMatchObject({ ok: true });
    expect(m.closeStream(id, 'spring-menu')).toEqual({ ok: true });
    expect(events.filter((e) => e.type === 'streams')).toHaveLength(1);
    expect(m.getStreams(id)).toMatchObject({ open: [], everOpened: true });
  });
  it('writes nothing in a closed org, and knows no unknown one', () => {
    fs.writeFileSync(path.join(h.hq, 'org.yaml'), 'org: {id: ACME, name: Lumen Bakery, status: closed}\n');
    const m = make();
    const id = m.registry.add(h.hq).id;
    const before = h.get('streams/spring-menu/stream.md');
    expect(m.getStreams(id).readOnly).toBe(true);
    expect(m.closeStream(id, 'spring-menu')).toEqual({ ok: false, reason: 'closedOrg' });
    expect(h.get('streams/spring-menu/stream.md')).toBe(before);
    expect(m.getStreams('nope').state).toBe('hidden');
  });
  const files = () => ['stream.md', 'events.md'].map((f) => h.get(`streams/spring-menu/${f}`)).concat(h.get('streams/README.md'));
  it('a shutdown writes the pending close once; an unknown org is ignored', async () => {
    const m = make();
    const id = m.registry.add(h.hq).id;
    m.setPendingStreamCloses([{ orgId: id, slug: 'spring-menu' }, { orgId: 'nope', slug: 'spring-menu' }]);
    await m.shutdown();
    expect(h.get('streams/spring-menu/stream.md')).toContain('status: closed');
    const after = files();
    await m.shutdown();
    expect(files()).toEqual(after);
    expect(events.filter((e) => e.type === 'streams')).toHaveLength(1);
  });
  it('writes nothing at shutdown when the close was undone, or already asked for', async () => {
    const m = make();
    const id = m.registry.add(h.hq).id;
    const before = files();
    m.setPendingStreamCloses([{ orgId: id, slug: 'spring-menu' }]);
    m.setPendingStreamCloses([]);
    await m.shutdown();
    expect(files()).toEqual(before);
    m.setPendingStreamCloses([{ orgId: id, slug: 'spring-menu' }]);
    expect(m.closeStream(id, 'spring-menu')).toEqual({ ok: true });
    await m.shutdown();
    expect(events.filter((e) => e.type === 'streams')).toHaveLength(1);
  });
  it('writes nothing when the quit is cancelled, and writes it when it is confirmed', async () => {
    const m = make();
    const id = m.registry.add(h.hq).id;
    const before = files();
    m.setPendingStreamCloses([{ orgId: id, slug: 'spring-menu' }]);
    let go = false;
    const quit = new QuitCoordinator({
      handoverCheck: async () => go,
      guard: { run: async (_s: unknown, _l: unknown, fn: () => Promise<void>) => fn(), dropAll: () => undefined, changed: () => undefined, requeue: () => undefined } as never,
      label: 'Quit',
      pendingText: '',
      forceStopAll: async () => undefined,
      shutdown: () => m.shutdown(),
      exit: () => undefined,
    });
    expect(await quit.request()).toBe(false);
    expect(files()).toEqual(before);
    go = true;
    expect(await quit.request()).toBe(true);
    expect(h.get('streams/spring-menu/stream.md')).toContain('status: closed');
  });

  it("tells the view whether there are streams to wait for", () => {
    const m = make();
    const id = m.registry.add(h.hq).id;
    expect(m.view(id)?.hasStreams).toBe(true);
    fs.rmSync(path.join(h.hq, 'streams', 'README.md'));
    expect(m.view(id)?.hasStreams).toBe(false);
  });
});
