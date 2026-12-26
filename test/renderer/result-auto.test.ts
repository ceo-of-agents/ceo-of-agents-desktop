// The rule for a result that opens by itself, one condition at a time.
import { describe, expect, it } from 'vitest';
import { autoOpenBlock, type AutoOpenAnswer, type AutoOpenPlace } from '../../src/renderer/result-auto';

const place: AutoOpenPlace = { windowWidth: 1280, windowActive: true, chatAtEnd: true, resultOpen: false, panelHidden: false, pointerInPanel: false, focus: 'composer', composing: false, composerEmpty: true, covered: false };
const file = { fileId: 'f', version: 'v1' };
const answer: AutoOpenAnswer = { turnFailed: false, entries: new Set(['now']), results: [{ openable: true, versions: [file] }], shown: new Map(), closed: new Set() };
const shownBy = (entry: string, version = 'v1') => new Map([['f', new Map([[version, entry]])]]);

describe('autoOpenBlock', () => {
  it('lets one openable result through', () => {
    expect(autoOpenBlock(place, answer)).toBeNull();
    expect(autoOpenBlock({ ...place, focus: 'body' }, answer)).toBeNull();
  });

  it.each<[Partial<AutoOpenPlace>, string]>([
    [{ windowWidth: 1279 }, 'narrow'],
    [{ windowActive: false }, 'window'],
    [{ chatAtEnd: false }, 'reading'],
    [{ resultOpen: true }, 'result-open'],
    [{ panelHidden: true }, 'panel-hidden'],
    [{ pointerInPanel: true }, 'pointer'],
    [{ focus: 'elsewhere' }, 'focus'],
    [{ composing: true }, 'composing'],
    [{ composerEmpty: false }, 'composer'],
    [{ covered: true }, 'covered'],
  ])('is stopped by the window: %o', (patch, why) => expect(autoOpenBlock({ ...place, ...patch }, answer)).toBe(why));

  it.each<[Partial<AutoOpenAnswer>, string]>([
    [{ turnFailed: true }, 'turn-failed'],
    [{ results: [] }, 'count'],
    [{ results: [...answer.results, ...answer.results] }, 'count'],
    [{ results: [{ openable: false, versions: [file] }] }, 'not-openable'],
    [{ results: [{ openable: true, versions: [] }] }, 'unknown-version'],
    [{ shown: null }, 'storage'],
    [{ closed: null }, 'storage'],
    [{ closed: new Set(['f']) }, 'closed'],
    [{ shown: shownBy('before') }, 'shown-before'],
  ])('is stopped by the answer: %o', (patch, why) => expect(autoOpenBlock(place, { ...answer, ...patch })).toBe(why));

  it('is not stopped by its own card, nor by another version', () => {
    expect(autoOpenBlock(place, { ...answer, shown: shownBy('now') })).toBeNull();
    expect(autoOpenBlock(place, { ...answer, shown: shownBy('before', 'v0') })).toBeNull();
  });
});
