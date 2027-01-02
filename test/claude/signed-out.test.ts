// A turn that failed because Claude Code is not signed in: plain words instead of its own, and the requirements are checked again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isSignedOutFailure } from '../../src/main/claude/result-outcome';
import { ClaudeSession } from '../../src/main/claude/session';
import { Thread, type TurnResult } from '../../src/main/org/thread';
import { t } from '../../src/shared/strings';
import { waitFor } from '../org/helpers';
import { failure, init, said, scripted, synthetic } from './scripted-claude';

const LOGIN = 'Not logged in · Please run /login';
const EXPIRED = 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired."}}';

describe('isSignedOutFailure', () => {
  it('knows the words, and HTTP 401', () => {
    expect(isSignedOutFailure(LOGIN)).toBe(true);
    expect(isSignedOutFailure('Invalid API key · Please run /login')).toBe(true);
    expect(isSignedOutFailure('anything', 401)).toBe(true);
    expect(isSignedOutFailure('OAuth token revoked · Please run /login', 403)).toBe(true);
  });
  it('leaves other failures', () => {
    expect(isSignedOutFailure('API Error: 500 authentication service is down', 500)).toBe(false);
    expect(isSignedOutFailure('API Error: 400 prompt is too long', 400)).toBe(false);
  });
});

describe('a turn that failed for want of a sign-in', () => {
  let dir: string;
  let th: Thread | null = null;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coa-signed-out-'));
  });
  afterEach(async () => {
    await th?.stop();
    th = null;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function turn(steps: unknown[]) {
    let checks = 0;
    th = new Thread({
      orgId: 'o1', threadId: 'cos', title: 'T', speaker: 'Ada', logFile: path.join(dir, 'log.jsonl'),
      makeSession: () => new ClaudeSession({ claudePath: 'claude', cwd: dir, args: ['-p'], spawner: scripted(dir, steps) }),
      sessions: { get: () => null, set: () => undefined, clear: () => undefined },
      onSignedOut: () => void checks++,
      emit: () => undefined,
    });
    const results: TurnResult[] = [];
    th.onTurnEnd((r) => results.push(r));
    th.enqueue('hi', 'user', { kind: 'user', author: 'You', text: 'hi' });
    await waitFor(() => results.length > 0);
    const of = (kind: string) => th!.info().entries.filter((e) => e.kind === kind);
    return { of, checks };
  }

  it.each([[LOGIN, undefined], [EXPIRED, 401]])('says it in plain words and asks for a new check (%s)', async (said_, status) => {
    const x = await turn([init, synthetic(said_), failure(said_, status as number)]);
    expect(x.of('assistant')).toEqual([]);
    expect(x.of('error').map((e) => e.text)).toEqual([t('signin.required')]);
    expect(x.of('error')[0].noRetry).toBeUndefined();
    expect(x.of('error')[0].signIn).toBe(true);
    expect(x.checks).toBe(1);
  });

  it('is not an answer that only says "please run /login"', async () => {
    const answer = 'If you see that, please run /login in a terminal.';
    const x = await turn([init, said(answer), { type: 'result', subtype: 'success', is_error: false, result: answer, num_turns: 1, session_id: 's1' }]);
    expect(x.of('assistant').map((e) => e.text)).toEqual([answer]);
    expect(x.of('error')).toEqual([]);
    expect(x.checks).toBe(0);
  });

  it('is not what the model wrote before another failure', async () => {
    const x = await turn([init, said('Please run /login'), failure('API Error: 500 overloaded', 500)]);
    expect(x.of('error').map((e) => e.text)).toEqual(['API Error: 500 overloaded']);
    expect(x.checks).toBe(0);
  });
});
