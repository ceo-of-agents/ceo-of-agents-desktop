import { describe, expect, it } from 'vitest';
import { CHART_VIEW, closeView, currentChat, showView, tabOrder, toggleView, viewFor, type MainViews } from '../../src/renderer/view-logic';

const tabs = [{ tabId: 'a1' }, { tabId: 'b2' }];

describe('tabOrder', () => {
  it('is the chief of staff then the department chats, never the chart', () => {
    expect(tabOrder(tabs)).toEqual(['cos', 'tab:a1', 'tab:b2']);
    expect(tabOrder([])).toEqual(['cos']);
    expect(tabOrder(tabs)).not.toContain(CHART_VIEW);
  });
});

describe('view state', () => {
  it('shows the chat by default, opens, closes and toggles per org, returning the same object when nothing changes', () => {
    const none: MainViews = {};
    expect(viewFor(none, 'x')).toBe('chat');
    const open = showView(none, 'x', 'chart');
    expect(viewFor(open, 'x')).toBe('chart');
    expect(showView(open, 'x', 'chart')).toBe(open);
    const closed = closeView(open, 'x');
    expect(viewFor(closed, 'x')).toBe('chat');
    expect(closeView(closed, 'x')).toBe(closed);
    expect(closeView(none, 'x')).toBe(none);
    expect(viewFor(toggleView(none, 'x', 'chart'), 'x')).toBe('chart');
    expect(viewFor(toggleView(open, 'x', 'chart'), 'x')).toBe('chat');
  });

  it('holds one view per org: the chart and Scheduled exclude each other', () => {
    const chart = showView({}, 'x', 'chart');
    const scheduled = toggleView(chart, 'x', 'scheduled');
    expect(viewFor(scheduled, 'x')).toBe('scheduled');
    expect(viewFor(toggleView(scheduled, 'x', 'chart'), 'x')).toBe('chart');
    expect(viewFor(toggleView(scheduled, 'x', 'scheduled'), 'x')).toBe('chat');
  });

  it('keeps orgs independent', () => {
    const a = showView({}, 'a', 'chart');
    expect(viewFor(a, 'b')).toBe('chat');
    const both = showView(a, 'b', 'scheduled');
    expect(viewFor(both, 'a')).toBe('chart');
    const bClosed = closeView(both, 'b');
    expect(viewFor(bClosed, 'a')).toBe('chart');
    expect(viewFor(bClosed, 'b')).toBe('chat');
  });
});

describe('chart and chats', () => {
  it('selecting a chat closes the chart (the select step is closeView on the org)', () => {
    let open: MainViews = showView({}, 'x', 'chart');
    let selected: Record<string, string> = { x: 'cos' };
    // What App.select does for a chat: remember it and close the chart for that org.
    selected = { ...selected, x: 'tab:a1' };
    open = closeView(open, 'x');
    expect(viewFor(open, 'x')).toBe('chat');
    expect(currentChat(selected.x, tabs)).toBe('tab:a1');
  });

  it('keeps the last chat while the chart is open and shows it again on close', () => {
    const selected = { x: 'tab:b2' };
    let open: MainViews = {};
    open = showView(open, 'x', 'chart');
    expect(viewFor(open, 'x')).toBe('chart');
    expect(currentChat(selected.x, tabs)).toBe('tab:b2');
    open = closeView(open, 'x');
    expect(viewFor(open, 'x')).toBe('chat');
    expect(currentChat(selected.x, tabs)).toBe('tab:b2');
  });

  it('falls back to the chief of staff when the remembered chat was closed meanwhile', () => {
    const open = showView({}, 'x', 'chart');
    expect(viewFor(open, 'x')).toBe('chart');
    expect(currentChat('tab:b2', [{ tabId: 'a1' }])).toBe('cos');
    expect(currentChat('tab:b2', [])).toBe('cos');
  });

  it('defaults to the chief of staff and never resolves to the chart id', () => {
    expect(currentChat(undefined, tabs)).toBe('cos');
    expect(currentChat('cos', tabs)).toBe('cos');
    expect(currentChat(CHART_VIEW, tabs)).toBe('cos');
  });
});
