import { describe, expect, it } from 'vitest';
import { claudeUpdateView, type ClaudeUpdateView } from '../../src/renderer/claude-update-view';
import { t } from '../../src/shared/strings';
import type { ClaudeUpdateState, ClaudeUpdateStatus } from '../../src/shared/types';

const status = (state: ClaudeUpdateState, native: boolean): ClaudeUpdateStatus => ({ state, native, current: '2.1.354', latest: '2.1.356', command: 'x', checking: false, error: 'boom' });

type Row = [ClaudeUpdateState, boolean, ClaudeUpdateView['bar'], string, ClaudeUpdateView['button'], boolean, boolean, boolean];
// state, native, bar, note, button, busy, command, failed
const table: Row[] = [
  ['unknown', true, null, 'settings.about.unknown', null, false, false, false],
  ['unknown', false, null, 'settings.about.unknown', null, false, false, false],
  ['upToDate', true, null, 'claudeUpdate.upToDate', null, false, false, false],
  ['upToDate', false, null, 'claudeUpdate.upToDate', null, false, false, false],
  ['available', true, 'update', 'claudeUpdate.newest', 'update', false, false, false],
  ['available', false, 'manual', 'claudeUpdate.newest', 'install', false, true, false],
  ['updating', true, 'running', 'claudeUpdate.running', 'update', true, false, false],
  ['updating', false, 'running', 'claudeUpdate.running', 'update', true, false, false],
  ['failed', true, 'failed', 'claudeUpdate.failedReason', 'retry', false, false, true],
  ['failed', false, null, 'claudeUpdate.failedReason', 'install', false, true, true],
  ['unsupported', true, null, 'claudeUpdate.unsupported', null, false, false, false],
  ['unsupported', false, null, 'claudeUpdate.unsupported', null, false, false, false],
  ['limited', true, null, 'claudeUpdate.limited', null, false, false, false],
  ['limited', false, null, 'claudeUpdate.limited', null, false, false, false],
  ['disabled', true, null, 'claudeUpdate.disabled', null, false, false, false],
  ['disabled', false, null, 'claudeUpdate.disabled', null, false, false, false],
  ['checkFailed', true, null, 'claudeUpdate.checkFailed', 'check', false, false, false],
  ['checkFailed', false, null, 'claudeUpdate.checkFailed', 'check', false, false, false],
];

describe('claudeUpdateView', () => {
  it.each(table)('%s, native %s', (state, native, bar, note, button, busy, command, failed) => {
    const v = claudeUpdateView(status(state, native));
    expect({ bar: v.bar, note: v.note.key, button: v.button, busy: v.busy, command: v.command, failed: v.failed }).toEqual({ bar, note, button, busy, command, failed });
    expect(t(v.note.key, v.note.vars)).not.toMatch(/\{\w+\}|^claudeUpdate\./);
  });
  it('shows nothing before the status is read', () => {
    expect(claudeUpdateView(null)).toMatchObject({ bar: null, button: null, note: { key: 'settings.about.unknown' } });
  });
});
