// The Skills IPC handlers: registered, wired to the service, and hostile arguments from the renderer give typed results (never a throw).
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (...a: unknown[]) => unknown>());
vi.mock('electron', () => ({
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  ipcMain: { handle: (name: string, fn: (...a: unknown[]) => unknown) => handlers.set(name, fn) },
}));

import { registerIpc } from '../src/main/ipc';
import { SkillsService } from '../src/main/skills/service';
import { makeEnv, makeSkill, rm, type TestEnv } from './skills/helpers';

interface Res {
  skills: Array<{ name: string }>;
  roles: Array<{ roleId: string; skills: unknown[] }>;
}
const call = (name: string, ...args: unknown[]) => handlers.get(name)!({}, ...args) as Promise<Res>;
let e: TestEnv;

beforeEach(() => {
  handlers.clear();
  e = makeEnv(1);
  const orgs = { summaries: () => e.hqs.map((o) => ({ id: o.id, name: o.name, hqPath: o.hqPath })), lastPrereq: () => null };
  registerIpc({ win: () => null, orgs: orgs as never, broker: {} as never, emit: () => undefined, guard: {} as never, setup: {} as never, appUpdate: {} as never, skills: new SkillsService(e.env) });
});
afterEach(() => rm(e.tmp));

const NAMES = ['listSkillSources', 'listSkills', 'getSkill', 'readSkillFile', 'readSkillFileForEdit', 'saveSkillFile', 'writeNewSkill', 'getSkillsAccount', 'getOrgSkills', 'connectSkill', 'disconnectSkill', 'addDraftToOrg', 'deleteDraftFromOrg', 'setRoleSkillMode', 'applySkillConnections', 'fixSkillDrift'];

describe('skills IPC', () => {
  it('registers every channel', () => {
    for (const n of NAMES) expect(handlers.has(n), n).toBe(true);
  });
  it('lists computer skills and reads one file of a skill; a path outside the skill is not found', async () => {
    makeSkill(path.join(e.configDir, 'skills'), 'notes', { files: { 'ref/a.md': 'Hello' } });
    const list = await call('listSkills', 'computer');
    expect(list.skills.map((s) => s.name)).toEqual(['notes']);
    expect(await call('readSkillFile', 'computer', 'notes', 'ref/a.md')).toMatchObject({ ok: true, text: 'Hello', binary: false });
    for (const p of ['../../x', '/etc/passwd', 'ref/../../x', 'nope.md', 'a\0b']) expect(await call('readSkillFile', 'computer', 'notes', p)).toMatchObject({ ok: false, reason: 'notFound' });
    expect(await call('readSkillFile', 'computer', '../notes', 'SKILL.md')).toMatchObject({ ok: false });
  });
  it('edit and write channels: a saved file lands, hostile arguments give typed results', async () => {
    makeSkill(path.join(e.hqs[0].hqPath, '.claude', 'skills'), 'notes', { files: { 'a.md': 'one' } });
    const r = (await call('readSkillFileForEdit', 'org:ACME', 'notes', 'a.md')) as unknown as { ok: boolean; version: string };
    expect(r.ok).toBe(true);
    expect(await call('saveSkillFile', 'org:ACME', 'notes', 'a.md', 'two', r.version)).toMatchObject({ ok: true });
    expect(await call('saveSkillFile', 'org:ACME', 'notes', '../../org.yaml', 'x', r.version)).toMatchObject({ ok: false });
    expect(await call('saveSkillFile', null, undefined, 5, {}, [])).toMatchObject({ ok: false });
    expect(await call('readSkillFileForEdit', {}, [], null)).toMatchObject({ ok: false });
    expect(await call('writeNewSkill', null)).toMatchObject({ ok: false, error: 'invalid' });
    expect(await call('writeNewSkill', { name: 'fresh', whatItDoes: 'Does a thing.', whenToUse: '', body: '' })).toMatchObject({ ok: true, name: 'fresh' });
    expect(await call('writeNewSkill', { name: 'fresh', whatItDoes: 'Does a thing.', whenToUse: '', body: '' })).toMatchObject({ ok: false, error: 'exists', suggestion: 'fresh-2' });
  });
  it('bad arguments never throw', async () => {
    expect(await call('listSkills', 5)).toMatchObject({ error: 'unknownSource', skills: [] });
    expect(await call('listSkills', '../x')).toMatchObject({ error: 'unknownSource' });
    expect(await call('getSkill', null, {})).toBeNull();
    expect(await call('getOrgSkills', { id: 1 })).toMatchObject({ roles: [] });
    expect(await call('connectSkill', null)).toMatchObject({ ok: false, reason: 'unknownOrg' });
    expect(await call('connectSkill', { orgId: 'ACME', roleId: 'cos', sourceId: 7, name: {} })).toMatchObject({ ok: false });
    expect(await call('disconnectSkill', 'x')).toMatchObject({ ok: false, reason: 'unknownOrg' });
    expect(await call('addDraftToOrg', 5, 'x')).toMatchObject({ ok: false });
    expect(await call('deleteDraftFromOrg', undefined, 'x')).toMatchObject({ ok: false });
    expect(await call('setRoleSkillMode', 'ACME', 'cos', 'bogus')).toMatchObject({ ok: false });
    expect(await call('applySkillConnections', 'nope')).toEqual([]);
    expect(await call('fixSkillDrift', 'ACME', 9)).toMatchObject({ ok: false });
  });
  it('connect through the channel copies into the org', async () => {
    makeSkill(path.join(e.configDir, 'skills'), 'notes');
    const r = await call('connectSkill', { orgId: 'ACME', roleId: 'engineering', sourceId: 'computer', name: 'notes' });
    expect(r).toMatchObject({ ok: true, ref: 'org/notes', createdCopy: true });
    expect((await call('getOrgSkills', 'ACME')).roles.find((x) => x.roleId === 'engineering')!.skills).toHaveLength(1);
  });
});
