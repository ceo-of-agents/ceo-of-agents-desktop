// What the main column shows: a chat (the chief of staff or a department), the Org chart, the Scheduled view or one stream. The last
// three are views, not tabs: the tab strip holds chats only, and one value per org says what replaces the thread, so they
// exclude each other. The last chat stays remembered meanwhile, so closing a view goes back to it. Pure helpers, no React.
import type { OrgId } from '../shared/types';

/** The id of the Org chart view (never a tab id). */
export const CHART_VIEW = 'org-chart';

export type MainView = 'chat' | 'chart' | 'scheduled' | 'stream';

/** Per org: what the main column shows. A missing org shows the chat. */
export type MainViews = Record<OrgId, MainView>;

/** The thread id of a department chat's tab. */
export const tabThreadId = (tabId: string): string => `tab:${tabId}`;

/** The tab strip's order: the chief of staff first, then the department chats. The chart is never in it. */
export function tabOrder(visibleTabs: ReadonlyArray<{ tabId: string }>): string[] {
  return ['cos', ...visibleTabs.map((x) => tabThreadId(x.tabId))];
}

/** What the main column shows for an org. */
export const viewFor = (views: MainViews, orgId: OrgId): MainView => views[orgId] ?? 'chat';

/** Show a view for an org. Returns the same object when it already is shown. */
export function showView(views: MainViews, orgId: OrgId, view: MainView): MainViews {
  return viewFor(views, orgId) === view ? views : { ...views, [orgId]: view };
}

/** Back to the chat for an org. Returns the same object when it already shows it. */
export const closeView = (views: MainViews, orgId: OrgId): MainViews => showView(views, orgId, 'chat');

/** The stream view does not outlive the org on screen: every org shows its chat again. Returns the same object when none had it. */
export function closeStreamViews(views: MainViews): MainViews {
  const ids = Object.keys(views).filter((id) => views[id] === 'stream');
  return ids.length === 0 ? views : ids.reduce(closeView, views);
}

/** Open a view, or go back to the chat when it is the one shown. */
export const toggleView = (views: MainViews, orgId: OrgId, view: MainView): MainViews => showView(views, orgId, viewFor(views, orgId) === view ? 'chat' : view);

/** The chat the thread shows (or would show again when the chart closes): the remembered one, 'cos' when it is gone. */
export function currentChat(remembered: string | undefined, visibleTabs: ReadonlyArray<{ tabId: string }>): string {
  const wanted = remembered ?? 'cos';
  return tabOrder(visibleTabs).includes(wanted) ? wanted : 'cos';
}
