import { describe, expect, it } from 'vitest';
import { formatLineDuration } from '../../src/shared/duration';
import { modelFamily } from '../../src/shared/model-label';
import { processKind } from '../../src/shared/process-kind';

describe('the kind of an agent, from its name', () => {
  it('worker, reader, else other; case does not matter', () => {
    expect(['mike-worker', 'worker', 'general-purpose', 'Worker'].map(processKind)).toEqual(['worker', 'worker', 'worker', 'worker']);
    expect(['mike-reader', 'reader', 'Explore', 'READER'].map(processKind)).toEqual(['reader', 'reader', 'reader', 'reader']);
    expect(['designer', 'workers', 'Plan', 'mike'].map(processKind)).toEqual(['other', 'other', 'other', 'other']);
  });
});

describe('the model family', () => {
  it('from an alias or a full id; an unknown name as it is', () => {
    expect(['opus', 'sonnet[1m]', 'claude-haiku-4-5-20251001', 'claude-3-5-sonnet-20241022', 'fable', 'anthropic.claude-sonnet-5-5'].map(modelFamily)).toEqual(['Opus', 'Sonnet', 'Haiku', 'Sonnet', 'Fable', 'Sonnet']);
    expect(modelFamily('opusplan')).toBe('opusplan');
    expect(modelFamily('my-model')).toBe('my-model');
    expect([modelFamily(null), modelFamily(undefined)]).toEqual(['', '']);
  });
});

describe('the time of a line of running work', () => {
  const s = (seconds: number): string => formatLineDuration(seconds * 1000);
  it('seconds under 10 minutes, then minutes, then hours', () => {
    expect([s(0), s(26), s(64), s(9 * 60 + 59), s(600), s(20 * 60 + 42), s(59 * 60), s(3600), s(3600 + 5 * 60 + 9)])
      .toEqual(['0 s', '26 s', '1 min 4 s', '9 min 59 s', '10 min', '20 min', '59 min', '1 h 0 min', '1 h 5 min']);
  });
});
