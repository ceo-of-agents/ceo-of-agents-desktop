// @vitest-environment jsdom
// The permission card of a scheduled-task request, in a DOM.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionCard } from '../../src/renderer/ThreadView';
import { t } from '../../src/shared/strings';
import type { PermissionRequest } from '../../src/shared/types';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

function show(input: unknown, rule = ''): void {
  const request = { requestId: 'r1', threadKey: 'o|cos', orgId: 'o', threadId: 'cos', toolName: 'RemoteTrigger', input, summary: 'x', rule } as PermissionRequest;
  act(() => root.render(<PermissionCard request={request} onOpenSettings={() => undefined} />));
}
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const row = (label: string) => [...host.querySelectorAll('.task-row')].find((r) => r.querySelector('.task-label')?.textContent === label)?.querySelector('.task-value')?.textContent;
const events = (content: string) => ({ job_config: { ccr: { events: [{ data: { message: { content } } }] } } });

describe('PermissionCard: scheduled tasks', () => {
  it('shows a create in plain words, warns about all connectors, and has no Always allow even if a rule arrived', () => {
    const errors = vi.spyOn(console, 'error');
    show({ action: 'create', body: { name: 'Morning digest', cron_expression: '0 7 * * *', enabled: true, ...events('Summarise the day.') } }, 'RemoteTrigger');
    expect(host.textContent).toContain(t('task.action.create'));
    expect(row(t('task.row.name'))).toBe('Morning digest');
    expect(row(t('task.row.when'))).toContain('0 7 * * *');
    expect(row(t('task.row.when'))).toContain(t('task.when.zone'));
    expect(row(t('task.row.state'))).toBe(t('task.state.on'));
    expect(row(t('task.row.repositories'))).toBe(t('task.none'));
    expect(host.querySelector('.task-warning')?.textContent).toBe(t('task.connectors.all'));
    expect(button(t('permission.always'))).toBeUndefined();
    expect(host.querySelector('.ds-permission-card__rule')).toBeNull();
    expect(button(t('permission.allow'))).toBeDefined();
    expect(button(t('permission.deny'))).toBeDefined();
    expect(errors).not.toHaveBeenCalled(); // valid nesting inside the card's paragraph
    expect(host.textContent?.toLowerCase()).not.toMatch(/cron|trigger/);
  });

  it('keeps the instructions closed, then shows them as plain text', () => {
    show({ action: 'create', body: events('<img src=x onerror=alert(1)> **bold**\nsecond line') });
    expect(host.textContent).not.toContain('second line');
    const open = button(t('task.instructions.show'))!;
    expect(open.getAttribute('aria-expanded')).toBe('false');
    act(() => open.click());
    expect(button(t('task.instructions.hide'))?.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('.task-text')?.textContent).toBe('<img src=x onerror=alert(1)> **bold**\nsecond line');
    expect(host.querySelector('img')).toBeNull();
  });

  it('names what it cannot read and offers the raw request', () => {
    show({ action: 'update', trigger_id: 'trig_example', body: { webhook: 'https://example.com' } });
    expect(row(t('task.row.id'))).toBe('trig_example');
    expect(row(t('task.row.connectors'))).toBe(t('task.unchanged'));
    expect(row(t('task.row.repositories'))).toBeUndefined();
    expect(host.textContent).toContain(t('task.unread', { fields: 'webhook' }));
    act(() => button(t('task.request.show'))!.click());
    expect(host.textContent).toContain('"webhook": "https://example.com"');
  });

  it('a list request is one sentence', () => {
    show({ action: 'list' });
    expect(host.querySelector('.ds-permission-card__text')?.textContent).toBe(t('task.action.list'));
  });
});
