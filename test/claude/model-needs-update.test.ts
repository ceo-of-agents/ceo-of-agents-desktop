// A turn that failed because Claude Code is too old for the model: what is recognised, what session and thread keep (#192).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { modelNeedsNewer } from '../../src/main/claude/result-outcome';
import { ClaudeSession } from '../../src/main/claude/session';
import { Thread, type TurnResult } from '../../src/main/org/thread';
import { t } from '../../src/shared/strings';
import { waitFor } from '../org/helpers';
import { failure, init, said, scripted, synthetic } from './scripted-claude';

const DOC = 'Claude Code 2.1.354 does not support this model; version 2.1.400 or newer is required';
const API = `API Error: 400 ${DOC}`;
const CODE = 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","details":{"error_code":"claude_code_version_too_old"}}}';
const initOn = { ...init, model: 'claude-opus-5-5', claude_code_version: '2.1.354' };

describe('modelNeedsNewer', () => {
  it('reads the documented text, with or without the API prefix', () => {
    expect(modelNeedsNewer(DOC)).toEqual({ had: '2.1.354', required: '2.1.400' });
    expect(modelNeedsNewer(`${API}.`)).toEqual({ had: '2.1.354', required: '2.1.400' });
  });
  it('knows the error code alone, with no version', () => {
    expect(modelNeedsNewer(CODE)).toEqual({});
  });
  it('ignores lookalikes', () => {
    for (const text of [
      "Claude Code 2.1.354 is older than the minimum version required by your organization's policy",
      'Claude Code 2.1.354 or later is required for your organization',
      'Claude Code 2.1.354 does not support this model; version 2.1.400 or newer is recommended',
      'This model does not support images; version 2 or newer is required',
      'claude_code_version_too_old_for_org',
      'API Error: 400 prompt is too long',
      '',
    ]) expect(modelNeedsNewer(text), text).toBeNull();
  });
});

describe('a turn that failed on a too old Claude Code', () => {
  let dir: string;
  let th: Thread | null = null;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-need-'));
  });
  afterEach(async () => {
    await th?.stop();
    th = null;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function turn(steps: unknown[]) {
    th = new Thread({
      orgId: 'o1', threadId: 'cos', title: 'T', speaker: 'Ada', logFile: path.join(dir, 'log.jsonl'),
      makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner: scripted(dir, steps) }),
      sessions: { get: () => null, set: () => undefined, clear: () => undefined },
      emit: () => undefined,
    });
    const results: TurnResult[] = [];
    th.onTurnEnd((r) => results.push(r));
    th.enqueue('hi', 'user', { kind: 'user', author: 'You', text: 'hi' });
    await waitFor(() => results.length > 0);
    const of = (kind: string) => th!.info().entries.filter((e) => e.kind === kind);
    return { results, of };
  }

  it('says it once, in plain words, with the versions and the model, and no raw detail', async () => {
    const x = await turn([initOn, synthetic(API), failure(API, 400)]);
    expect(x.of('assistant')).toEqual([]);
    const [error] = x.of('error');
    expect(error.text).toBe(t('model.needsUpdate.version', { model: 'Opus 5.5', required: '2.1.400' }));
    expect(error.modelUpdate).toEqual({ model: 'Opus 5.5', required: '2.1.400', had: '2.1.354' });
    expect(error.noRetry).toBe(true);
    expect(error.detail).toBeUndefined();
    expect(x.results[0].needsUpdate).toEqual({ required: '2.1.400', had: '2.1.354' });
  });

  it('takes the version that failed from the init message when only the code came', async () => {
    const [error] = (await turn([initOn, synthetic(CODE), failure(CODE, 400)])).of('error');
    expect(error.modelUpdate).toEqual({ model: 'Opus 5.5', had: '2.1.354' });
    expect(error.text).toBe(t('model.needsUpdate', { model: 'Opus 5.5' }));
  });

  it('calls it "This model" when no model is known', async () => {
    const [error] = (await turn([init, synthetic(API), failure(API, 400)])).of('error');
    expect(error.modelUpdate!.model).toBe(t('model.thisModel'));
  });

  it('is not what the model wrote when it quotes the text', async () => {
    const x = await turn([initOn, said(API), failure(API, 500)]);
    expect(x.results[0].needsUpdate).toBeUndefined();
    expect(x.of('error')[0]?.modelUpdate).toBeUndefined();
  });

  it('is not read from a turn that worked', async () => {
    const x = await turn([initOn, said(DOC), { type: 'result', subtype: 'success', is_error: false, result: DOC, num_turns: 1, session_id: 's1' }]);
    expect(x.results[0].needsUpdate).toBeUndefined();
    expect(x.of('error')).toEqual([]);
  });

  it('leaves another 400 as it was', async () => {
    const other = 'API Error: 400 messages: text content blocks must be non-empty';
    const [error] = (await turn([initOn, synthetic(other), failure(other, 400)])).of('error');
    expect(error).toMatchObject({ text: other, noRetry: true });
    expect(error.modelUpdate).toBeUndefined();
  });
});
