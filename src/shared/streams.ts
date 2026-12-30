// Streams: long-running subjects of an org. The shapes shared by main, the renderer and the IPC contract (`CoaApi` in `types.ts`).

/** A stream slug (plugin schema `stream/1`), the same shape as a chapter slug. */
export const STREAM_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
/** True for a usable slug: `none` is not one. */
export function isStreamSlug(s: unknown): s is string {
  return typeof s === 'string' && s !== 'none' && STREAM_SLUG_RE.test(s);
}

export const STREAM_EVENT_KINDS = ['decision', 'done', 'delivery', 'result', 'position', 'fact'] as const;
export type StreamEventKind = (typeof STREAM_EVENT_KINDS)[number];
export interface StreamEvent { date: string; kind: StreamEventKind; text: string }

/** What `state.md` adds to the page of a stream. */
export interface StreamDigest { asOf: string; lines: string[]; questions: string[]; /** Events of the diary that came after it was written; null when the events it was built on changed. */ newer: number | null }

/** An open stream as the panel lists it. `lastEvent` is the day of its newest event, null when it has none (the panel then says when it was `opened`). */
export interface StreamSummary { slug: string; title: string; line: string | null; lineAsOf: string | null; opened: string | null; lastEvent: string | null; unreadable?: true;
  /** Item codes its page (or a page merged into it) lists under `## To tag`. */
  items?: string[] }
/** Events newest first; `topics` are topic card slugs, tagged on the card or listed by the page. `digest` is absent without a `state.md`, or with one that breaks its format. */
export interface StreamDetail extends StreamSummary { events: StreamEvent[]; topics: string[]; digest?: StreamDigest }

export type StreamFindStatus = 'none' | 'running' | 'paused' | 'failed' | 'ready' | 'nothing';
/** Most facts first. */
export interface StreamSuggestion { id: string; title: string; line: string; facts: number }
export interface StreamFind { status: StreamFindStatus; done: number; total: number; error: string | null; suggestions: StreamSuggestion[]; incomplete: boolean }
export const EMPTY_STREAM_FIND: StreamFind = { status: 'none', done: 0, total: 0, error: null, suggestions: [], incomplete: false };

/** A stream and its topics (topic card slugs). */
export interface StreamTopics { slug: string; title: string; closed?: true; topics: string[] }

export interface StreamsInfo {
  /** `hidden`: the org has no `streams/README.md`. */
  state: 'hidden' | 'unreadable' | 'ready';
  /** Newest last event first, a stream with none by the day it was opened. */
  open: StreamSummary[];
  /** A stream exists, open or closed. */
  everOpened: boolean;
  /** Every known slug -> the slug it reads as (`merged_into` resolved, no loop); an unknown slug is absent. */
  aliases: Record<string, string>;
  /** Topic cards of the org. */
  topicCount: number;
  /**
   * Every stream, open or closed, with at least one topic, by slug; a merged stream's topics count under the stream it reads as.
   * Null when the topic cards folder is there but could not be read, or when the streams could not be read: nobody knows then,
   * which is not the same as "no topics".
   */
  topicStreams: StreamTopics[] | null;
  /** The org is closed: nothing can be written. */
  readOnly: boolean;
  find: StreamFind;
  /** "No thanks", per org. */
  dismissed: boolean;
}

export const MIN_TOPICS_TO_OFFER = 5;
export const STREAMS_SHOWN = 5;
export const SUGGESTIONS_SHOWN = 30;
export const EVENTS_SHOWN = 10;

export interface StreamFindEstimate { topics: number; calls: number; inputTokens: number; outputTokens: number; model: string }
export type StreamFindFailure = 'updateOrg' | 'unknownOrg' | 'cantStart' | 'closedOrg';
export type StreamFindEstimateResult = { ok: true; estimate: StreamFindEstimate } | { ok: false; reason: StreamFindFailure };
export type StreamFindResult = { ok: true; find: StreamFind } | { ok: false; reason: StreamFindFailure };
export type StreamDetailResult = { ok: true; stream: StreamDetail } | { ok: false; reason: 'gone' | 'unreadable' };
export type StreamCloseResult = { ok: true } | { ok: false; reason: 'gone' | 'closedOrg' | 'changed' | 'failed' | 'tooLarge' };
export interface PendingStreamClose { orgId: string; slug: string }
/** More closes than this cannot wait for their Undo at once; a longer list is read as none. */
export const MAX_PENDING_CLOSES = 50;
/** `created`: new slugs; `failed` and `existing` (the stream was there already): suggestion ids. */
export interface StreamCreateResult { created: string[]; failed: string[]; existing: string[] }
