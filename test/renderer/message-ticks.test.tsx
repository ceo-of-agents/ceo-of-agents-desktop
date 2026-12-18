// The ticks next to a sent message: logic of the kept state, and their words.
import { describe, expect, it } from 'vitest';
import { nextTicks, tickLabel } from '../../src/renderer/thread-logic';
import { t } from '../../src/shared/strings';

describe('nextTicks', () => {
  it('shows what Claude Code reports now', () => {
    expect(nextTicks(undefined, { a: 'queued' })).toEqual({ a: 'queued' });
    expect(nextTicks({ a: 'queued' }, { a: 'taken' })).toEqual({ a: 'taken' });
  });
  it('keeps a taken message taken after its answer (it is no longer reported)', () => {
    expect(nextTicks({ a: 'taken' }, {})).toEqual({ a: 'taken' });
    expect(nextTicks({ a: 'taken', b: 'queued' }, { b: 'queued' })).toEqual({ a: 'taken', b: 'queued' });
  });
  it('keeps a withdrawn message withdrawn', () => {
    expect(nextTicks({ a: 'withdrawn' }, {})).toEqual({ a: 'withdrawn' });
  });
  it('drops a message last seen queued that vanished (stopped or failed): no guess', () => {
    expect(nextTicks({ a: 'queued' }, undefined)).toEqual({});
  });
});

describe('tickLabel', () => {
  it('each state has its own words', () => {
    expect(tickLabel('queued')).toBe(t('thread.tick.queued'));
    expect(tickLabel('taken')).toBe(t('thread.tick.taken'));
    expect(tickLabel('queued')).not.toBe(tickLabel('taken'));
  });
});
