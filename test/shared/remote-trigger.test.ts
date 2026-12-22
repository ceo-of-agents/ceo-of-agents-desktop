import { describe, expect, it } from 'vitest';
import { MAX_INSTRUCTIONS, onceText, parseRemoteTrigger, plainSchedule, remoteTriggerSummary, TASK_ACTIONS } from '../../src/shared/remote-trigger';
import { formatDateLongTime } from '../../src/shared/format';

const body = {
  name: 'Morning digest',
  cron_expression: '0 7 * * 1-5',
  enabled: true,
  mcp_connections: [{ connector_uuid: 'u-1', name: 'Calendar', url: 'https://mcp.example.com/sse' }],
  job_config: {
    ccr: {
      environment_id: 'env_example',
      session_context: { model: 'example-model', sources: [{ git_repository: { url: 'https://github.com/example/notes.git' } }], allowed_tools: ['Bash', 'Read'] },
      events: [{ data: { uuid: '00000000-0000-4000-8000-000000000000', session_id: '', type: 'user', parent_tool_use_id: null, message: { role: 'user', content: 'Summarise the day.' } } }],
    },
  },
};
const create = (b: unknown) => parseRemoteTrigger({ action: 'create', body: b });
const texts = (l?: { items: Array<{ text: string }> }) => l?.items.map((i) => i.text);

describe('parseRemoteTrigger', () => {
  it('reads a full create with nothing left unread', () => {
    const f = create(body);
    expect(f.unread).toEqual([]);
    expect(f.name?.text).toBe('Morning digest');
    expect(f.repeat?.text).toBe('0 7 * * 1-5');
    expect(f.enabled).toBe(true);
    expect(f.connectors?.kind === 'names' && texts(f.connectors.names)).toEqual(['Calendar (mcp.example.com)']);
    expect(texts(f.repositories)).toEqual(['example/notes']);
    expect(texts(f.allowedTools)).toEqual(['Bash', 'Read']);
    expect(f.model?.text).toBe('example-model');
    expect(f.environment?.text).toBe('env_example');
    expect(f.instructions?.text).toBe('Summarise the day.');
  });

  it('reads a standard create of a single run with nothing left unread', () => {
    const standard = (product_surface: unknown) =>
      create({
        name: 'One-off report',
        run_once_at: '2027-03-04T09:00:00Z',
        enabled: true,
        clear_mcp_connections: true,
        job_config: {
          ccr: {
            environment_id: 'env_example',
            product_surface,
            session_context: { model: 'example-model', sources: [{ git_repository: { url: 'https://github.com/example/notes' } }], allowed_tools: ['Read'], disallowed_tools: ['Bash'] },
            events: [{ data: { uuid: '00000000-0000-4000-8000-000000000000', session_id: '', type: 'user', parent_tool_use_id: null, message: { role: 'user', content: 'Write the report.' } } }],
          },
        },
      });
    expect(standard('PRODUCT_SURFACE_CODE_REMOTE').unread).toEqual([]);
    expect(standard('PRODUCT_SURFACE_OTHER').unread).toEqual(['job_config.ccr.product_surface']);
    expect(standard(null).unread).toEqual(['job_config.ccr.product_surface']);
  });

  it('reads a body given as a JSON string the same way', () => {
    expect(create(JSON.stringify(body))).toMatchObject({ unread: [], name: { text: 'Morning digest' } });
  });

  it('reads every action; those on a task carry its id and have no rows of a new one', () => {
    for (const action of TASK_ACTIONS) {
      const onTask = action !== 'list' && action !== 'create';
      const f = parseRemoteTrigger({ action, ...(onTask ? { trigger_id: 'trig_example' } : {}), ...(action === 'create' || action === 'update' ? { body: {} } : {}) });
      expect(f.action).toBe(action);
      expect(f.unread, action).toEqual([]);
      expect(f.taskId?.text).toBe(onTask ? 'trig_example' : undefined);
      if (action !== 'create' && action !== 'update') expect(f.connectors).toBeUndefined();
    }
  });

  it('says which connectors a new or changed task gets', () => {
    expect(create({}).connectors).toEqual({ kind: 'all' });
    expect(create({ mcp_connections: [] }).connectors).toEqual({ kind: 'all' });
    expect(create({ clear_mcp_connections: true }).connectors).toEqual({ kind: 'none' });
    const update = (b: unknown) => parseRemoteTrigger({ action: 'update', trigger_id: 't', body: b });
    expect(update({ enabled: false }).connectors).toEqual({ kind: 'unchanged' });
    expect(update({ clear_mcp_connections: true }).connectors).toEqual({ kind: 'none' });
    expect(update({ mcp_connections: [] })).toMatchObject({ connectors: { kind: 'unclear' }, unread: ['mcp_connections'] });
  });

  it('flags contradictory or odd connector fields', () => {
    const both = create({ clear_mcp_connections: true, mcp_connections: [{ name: 'Mail' }] });
    expect(both.connectors?.kind).toBe('unclear');
    expect(both.unread).toEqual(['mcp_connections', 'clear_mcp_connections']);
    expect(create({ clear_mcp_connections: 'true' })).toMatchObject({ connectors: { kind: 'all' }, unread: ['clear_mcp_connections'] });
    expect(create({ mcp_connections: 'Mail' })).toMatchObject({ connectors: { kind: 'all' }, unread: ['mcp_connections'] });
    const odd = create({ mcp_connections: ['Mail', { url: 'https://mcp.example.org/x', scope: 'all' }, 7] });
    expect(odd.connectors?.kind === 'names' && texts(odd.connectors.names)).toEqual(['Mail', 'mcp.example.org', 'Connector with no name']);
    expect(odd.unread).toContain('mcp_connections.scope');
  });

  it('a new task with no repository says none; a change that names none has no row', () => {
    expect(create({}).repositories).toEqual({ items: [], more: 0 });
    expect(parseRemoteTrigger({ action: 'update', trigger_id: 't', body: { name: 'x' } }).repositories).toBeUndefined();
  });

  it('names the host of a repository that is not on github.com and flags what it cannot read', () => {
    const repo = (url: unknown) => create({ job_config: { ccr: { session_context: { sources: [{ git_repository: { url } }] } } } });
    expect(texts(repo('https://git.example.com/a/b').repositories)).toEqual(['git.example.com/a/b']);
    expect(texts(repo('git@github.com:example/notes.git').repositories)).toEqual(['example/notes']);
    expect(repo('not a url').unread).toEqual(['sources.git_repository.url']);
    expect(texts(repo('https://user:secret@github.com/a/b').repositories)).toEqual(['a/b']);
    expect(repo(5).unread).toEqual(['sources.git_repository.url']);
  });

  it('lists every field it does not recognise, at any depth', () => {
    const f = create({ surprise: 1, job_config: { other: 1, ccr: { extra: 1, session_context: { cwd: '/' }, events: [{ data: { type: 'system', message: { content: 'x', role: 'assistant' }, more: 1 }, flag: 1 }] } } });
    expect(f.unread).toEqual(['surprise', 'job_config.other', 'job_config.ccr.extra', 'session_context.cwd', 'events.flag', 'events.data.more', 'events.data.type', 'events.data.message.role']);
    expect(create(JSON.parse('{"__proto__": {"a": 1}}')).unread).toEqual(['__proto__']);
  });

  it('never throws on malformed input, and says what it cannot read', () => {
    for (const input of [null, undefined, 7, 'x', [], {}]) expect(parseRemoteTrigger(input)).toMatchObject({ action: 'unknown' });
    expect(parseRemoteTrigger({ action: 'delete_all' })).toMatchObject({ action: 'unknown', unread: ['action'] });
    expect(create('{ nope').unread).toEqual(['body']);
    expect(create([1]).unread).toEqual(['body']);
    expect(parseRemoteTrigger({ action: 'run' }).unread).toEqual(['trigger_id']);
    expect(parseRemoteTrigger({ action: 'run', trigger_id: 't', body: { prompt: 'other' } }).unread).toEqual(['body']);
    expect(parseRemoteTrigger({ action: 'list', extra: true }).unread).toEqual(['extra']);
    const wrong = create({ name: 1, enabled: 'yes', run_once_at: 'tomorrow', job_config: { ccr: { events: 'x', session_context: { sources: {}, allowed_tools: 'Bash' } } } });
    expect(wrong.unread).toEqual(['name', 'run_once_at', 'enabled', 'allowed_tools', 'sources', 'events']);
    const content = create({ job_config: { ccr: { events: [{ data: { message: { content: [{ type: 'text', text: 'a' }, { type: 'image' }] } } }, 3] } } });
    expect(content.instructions?.text).toBe('a');
    expect(content.unread).toEqual(['events.data.message.content', 'events']);
  });

  it('cleans hostile text and shows where it was cut', () => {
    const f = create({
      name: `Safe\u202eevil\nsecond line\u0007\u200b${'x'.repeat(500)}`,
      job_config: { ccr: { events: [{ data: { message: { content: `one\r\ntwo\u001b[2J\u2066${'y'.repeat(MAX_INSTRUCTIONS)}` } } }] } },
      mcp_connections: Array.from({ length: 60 }, (_, i) => ({ name: `c${i}` })),
    });
    expect(f.name?.text.startsWith('Safeevil second linexxx')).toBe(true);
    expect(f.name).toMatchObject({ cut: true });
    expect(f.name?.text).toHaveLength(200);
    expect(f.instructions?.text.startsWith('one\ntwo[2J')).toBe(true);
    expect(f.instructions?.cut).toBe(true);
    expect(f.connectors?.kind === 'names' && f.connectors.names.more).toBe(10);
    expect(f.raw.text).toContain('\\u{202e}');
    expect(f.raw.text).not.toMatch(/[\u202e\u2066\u200b]/);
    expect(f.raw.cut).toBe(false);
  });

  it('both times given: both are kept and the card is told', () => {
    const f = create({ cron_expression: '0 7 * * *', run_once_at: '2027-01-05T07:00:00Z' });
    expect(f.once && f.repeat).toBeTruthy();
    expect(f.unread).toEqual(['run_once_at', 'cron_expression']);
  });
});

describe('when a task runs', () => {
  it('shows a single run in the local date and time, and leaves an unreadable one as written', () => {
    const once = create({ run_once_at: '2027-01-05T07:30:00Z' }).once!;
    expect(onceText(once)).toBe(`${formatDateLongTime(new Date('2027-01-05T07:30:00Z'))} (your time)`);
    for (const raw of ['2027-02-30T07:00:00Z', '2027-01-05T07:00:00', '5 January', '2027-01-05']) {
      const f = create({ run_once_at: raw });
      expect(f.once?.at, raw).toBeNull();
      expect(onceText(f.once!)).toBe(raw);
    }
  });

  it('puts only the plain shapes in words', () => {
    expect(plainSchedule('0 7 * * *', 'en-GB')).toBe('Every day at 07:00');
    expect(plainSchedule('30 18 * * 1-5', 'en-GB')).toBe('Every week, Monday to Friday, at 18:30');
    expect(plainSchedule('0 9 * * 1', 'en-GB')).toBe('Every Monday at 09:00');
    expect(plainSchedule('0 9 * * 7', 'en-GB')).toBe('Every Sunday at 09:00');
    expect(plainSchedule('0 9 1 * *', 'en-GB')).toBe('Every month on day 1 at 09:00');
    expect(plainSchedule('5 * * * *', 'en-GB')).toBe('Every hour at minute 5');
    expect(plainSchedule('*/15 * * * *', 'en-GB')).toBe('Every 15 minutes');
    expect(plainSchedule('0 */6 * * *', 'en-GB')).toBe('Every 6 hours, at minute 0');
    for (const x of ['', '* * * * *', '0 7 * 1 *', '0 7 1 * 1', '0 7,19 * * *', '*/7 * * * *', '0 */5 * * *', '60 7 * * *', '0 24 * * *', '0 7 * * MON', '@daily', '0 7 * *', '0 0 7 * * *']) {
      expect(plainSchedule(x, 'en-GB'), x).toBeNull();
    }
  });
});

describe('remoteTriggerSummary', () => {
  it('is one plain line', () => {
    expect(remoteTriggerSummary({ action: 'list' })).toBe('See your scheduled tasks');
    expect(remoteTriggerSummary({ action: 'create', body })).toBe('Create a scheduled task: Morning digest');
    expect(remoteTriggerSummary({ action: 'run', trigger_id: 'trig_example' })).toBe('Run a scheduled task now: trig_example');
    expect(remoteTriggerSummary({ action: 'create', body: { name: `a\n${'b'.repeat(200)}` } })).not.toContain('\n');
  });
});
