// What is kept of an attempt to create a task, read back from its file. All data is invented.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CREATIONS_SCHEMA, readCreations } from '../../src/main/scheduled/creations-store';

const HASH = 'a'.repeat(64);
const entry = { id: 'p', at: '2027-03-01T10:00:00Z', account: HASH, instructionsHash: HASH, nameHash: HASH, owner: 'cos', blockedTools: ['Bash'] };

let file: string;
beforeEach(() => void (file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-creations-')), 'creations.json')));
afterEach(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));

const read = (more: object) => {
  fs.writeFileSync(file, JSON.stringify({ schema: CREATIONS_SCHEMA, tasks: [{ ...entry, ...more }] }));
  return readCreations(file).get('p');
};

describe('an attempt read back', () => {
  it('without them was given nothing', () => {
    expect(read({})).toStrictEqual({ ...entry, connectors: [], repositories: [] });
  });

  it('keeps them as written', () => {
    const given = { connectors: ['Drive'], connectorsHash: HASH, repositories: ['example/notes'] };
    expect(read(given)).toStrictEqual({ ...entry, ...given });
  });

  it.each([
    ['connectors that are a text', { connectors: 'Drive' }, { connectors: [''], repositories: [] }],
    ['connectors with a number', { connectors: ['Drive', 7] }, { connectors: [''], repositories: [] }],
    ['repositories that are null', { repositories: null }, { connectors: [], repositories: [''] }],
    ['a fingerprint that is none', { connectorsHash: 'x' }, { connectors: [''], repositories: [] }],
  ])('with %s matches nothing, never read as empty', (_name, more, expected) => {
    const got = read(more);
    expect(got).toMatchObject(expected);
    expect(got).not.toHaveProperty('connectorsHash');
  });
});
