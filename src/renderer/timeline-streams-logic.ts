// The stream filter of the Timeline: its chips and the topics it shows. Pure, no React.
import type { StreamsInfo } from '../shared/streams';
import type { TimelineTopic } from '../shared/timeline';
import type { OrgId } from '../shared/types';
import { NO_STREAM, streamName, type FilterChip, type StreamColors } from './waiting-streams-logic';

/** What the app hands to the Timeline for its stream filter. */
export interface TimelineStreams {
  info: StreamsInfo | null;
  colors: StreamColors;
  /** The chips that are on. */
  selected: readonly string[];
  onSelect(next: readonly string[]): void;
  /** The streams the row of chips draws with no chip on: they are the ones to color. */
  onVisible(orgId: OrgId, ids: readonly string[]): void;
}

export interface TimelineFilterView {
  /** One chip per stream with a topic here, open or closed: most topics first, then the latest topic, then name. Empty: no filter. */
  streams: FilterChip[];
  /** The "No stream" chip, when some topic has none. */
  none: number | null;
  /** The chips that are on, of those shown. Empty: all. */
  selected: string[];
  /** The topics the filter shows, null while it is off. */
  shown: ReadonlySet<string> | null;
}

export function filterTopics(topics: readonly TimelineTopic[], info: StreamsInfo | null | undefined, selected: readonly string[]): TimelineFilterView {
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  const found = (info?.state === 'ready' ? (info.topicStreams ?? []) : []).flatMap((stream) => {
    const ids = [...new Set(stream.topics)].filter((id) => byId.has(id));
    if (ids.length === 0) return [];
    const latest = ids.reduce((day, id) => (byId.get(id)!.end > day ? byId.get(id)!.end : day), '');
    return [{ id: stream.slug, label: streamName(stream), ids, latest }];
  });
  if (found.length === 0) return { streams: [], none: null, selected: [], shown: null };
  found.sort((a, b) => b.ids.length - a.ids.length || b.latest.localeCompare(a.latest) || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const tagged = new Set(found.flatMap((s) => s.ids));
  const untagged = [...byId.keys()].filter((id) => !tagged.has(id));
  const members = new Map(found.map((s) => [s.id, s.ids]));
  if (untagged.length > 0) members.set(NO_STREAM, untagged);
  const on = selected.filter((id) => members.has(id));
  return {
    streams: found.map((s) => ({ id: s.id, label: s.label, count: s.ids.length })),
    none: untagged.length > 0 ? untagged.length : null,
    selected: on,
    shown: on.length > 0 ? new Set(on.flatMap((id) => members.get(id)!)) : null,
  };
}
