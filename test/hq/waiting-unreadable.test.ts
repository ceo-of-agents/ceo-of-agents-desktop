// A list that cannot be read is told apart from an empty one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadHq } from '../../src/main/hq/read';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe('loadHq', () => {
  it('says so when company/state.md cannot be read, and not when it is empty', () => {
    const hq = fs.mkdtempSync(path.join(os.tmpdir(), 'hq-'));
    dirs.push(hq);
    expect(loadHq(hq).waitingUnreadable).toBe(true);
    fs.mkdirSync(path.join(hq, 'company'));
    fs.writeFileSync(path.join(hq, 'company', 'state.md'), '');
    expect(loadHq(hq).waitingUnreadable).toBe(false);
  });
});
