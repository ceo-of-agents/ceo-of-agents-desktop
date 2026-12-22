import { describe, expect, it } from 'vitest';
import { MODEL_LIST_FRESH_MS, MODEL_LIST_RETRY_MS, ModelLists } from '../../src/main/claude/model-list-service';
import type { ModelListResult } from '../../src/main/claude/model-list';
import type { ModelListState } from '../../src/shared/model-list';

const ok = (name: string): ModelListResult => ({ ok: true, models: [{ value: name, displayName: name }] });
const bad: ModelListResult = { ok: false, reason: 'timeout' };

function setup() {
  const s = { key: 'v1' as string | null, time: 1_000_000, reads: [] as ((r: ModelListResult) => void)[], events: [] as ModelListState[] };
  const lists = new ModelLists({
    key: () => s.key,
    read: () => new Promise<ModelListResult>((resolve) => s.reads.push(resolve)),
    changed: (_org, state) => s.events.push(state),
    now: () => s.time,
  });
  const finish = async (r: ModelListResult) => {
    s.reads[s.reads.length - 1](r);
    await new Promise((done) => setTimeout(done));
  };
  return { s, lists, finish };
}
const names = (st: ModelListState) => st.models?.map((m) => m.value) ?? null;

describe('ModelLists', () => {
  it('shares one reading and tells when it ends', async () => {
    const { s, lists, finish } = setup();
    expect(lists.get('o')).toEqual({ models: null, loading: true, reason: null });
    lists.get('o');
    lists.retry('o');
    expect(s.reads).toHaveLength(1);
    await finish(ok('a'));
    expect(s.events).toEqual([{ models: [{ value: 'a', displayName: 'a' }], loading: false, reason: null }]);
    lists.get('o');
    expect(s.reads).toHaveLength(1);
  });

  it('reads again when old, keeping the last good list meanwhile and after a failure', async () => {
    const { s, lists, finish } = setup();
    lists.get('o');
    await finish(ok('a'));
    s.time += MODEL_LIST_FRESH_MS;
    expect(lists.get('o')).toMatchObject({ loading: true });
    expect(names(lists.get('o'))).toEqual(['a']);
    await finish(bad);
    expect(lists.get('o')).toMatchObject({ loading: false, reason: 'timeout' });
    expect(names(lists.get('o'))).toEqual(['a']);
  });

  it('repeats a failed reading after a while, or at once on try again', async () => {
    const { s, lists, finish } = setup();
    lists.get('o');
    await finish(bad);
    lists.get('o');
    expect(s.reads).toHaveLength(1);
    lists.retry('o');
    expect(s.reads).toHaveLength(2);
    await finish(bad);
    s.time += MODEL_LIST_RETRY_MS;
    lists.get('o');
    expect(s.reads).toHaveLength(3);
  });

  it('reads again when the install or sign-in changes, only for orgs already asked for', async () => {
    const { s, lists, finish } = setup();
    lists.statusChanged();
    expect(s.reads).toHaveLength(0);
    lists.get('o');
    await finish(ok('a'));
    lists.statusChanged();
    expect(s.reads).toHaveLength(1);
    s.key = 'v2';
    lists.statusChanged();
    expect(s.reads).toHaveLength(2);
    s.key = 'v3'; // changes while that reading runs
    await finish(ok('b'));
    expect(s.reads).toHaveLength(3);
    await finish(ok('c'));
    await lists.settled('o');
    expect(names(lists.get('o'))).toEqual(['c']);
  });

  it('starts nothing while no process may start, and reads once it can', async () => {
    const { s, lists } = setup();
    s.key = null;
    expect(lists.get('o')).toEqual({ models: null, loading: false, reason: 'notReady' });
    expect(s.reads).toHaveLength(0);
    s.key = 'v1';
    lists.statusChanged();
    expect(s.reads).toHaveLength(1);
  });
});
