import { useContext, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { HeldNotesDialog, Icon, IconButton, InboxBanner, type HeldNote } from '@ceo-of-agents/design-system';
import { codeTitles } from '../shared/item-codes';
import { formatDayMonth } from '../shared/format';
import { t } from '../shared/strings';
import { stripMarkdown } from '../shared/strip-markdown';
import type { HeldNoteInfo, HeldNoteText } from '../shared/types';
import { api } from './api';
import { hiddenHeld, hiddenKey, hideHeld } from './held-hidden';
import { ItemCodeContext, Markdown } from './Markdown';

interface Row {
  info: HeldNoteInfo;
  gone: boolean;
}

/** The rows of an open dialog after the list changed: a note that left stays, marked gone; a new one goes at the end. */
export function mergeHeld(rows: readonly Row[], notes: readonly HeldNoteInfo[]): Row[] {
  const now = new Map(notes.map((n) => [n.id, n]));
  const kept = rows.map((r) => {
    const info = now.get(r.info.id);
    return info ? { info, gone: false } : { info: r.info, gone: true };
  });
  const seen = new Set(rows.map((r) => r.info.id));
  return [...kept, ...notes.filter((n) => !seen.has(n.id)).map((info) => ({ info, gone: false }))];
}

function since(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return formatDayMonth(new Date(y, m - 1, d), 'long', y !== new Date().getFullYear());
}

/**
 * The line "Set aside for later" above the chief of staff's message box, and the read-only dialog it opens. The list comes
 * with the thread's state; a text is read when its row opens. Keyed by org by the caller, so an answer for another org
 * finds nothing to update. The line can be closed: it then counts only the other notes, while the dialog lists all of them.
 */
export function HeldNotes({ orgId, notes, cosName, closed, blockedReason, inputRef, onAsk, onHidden, showRequest, onShowDone }: { orgId: string; notes: readonly HeldNoteInfo[]; cosName: string; closed: boolean; /** Why a message cannot be sent now. */ blockedReason?: string; inputRef: RefObject<HTMLTextAreaElement | null>; onAsk(id: string): void; /** The line was closed. */ onHidden?(): void; /** The menu asked for the dialog. */ showRequest?: { nonce: number } | null; onShowDone?(): void }) {
  const codes = useContext(ItemCodeContext);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(() => hiddenHeld(orgId));
  const shown = notes.filter((n) => !hidden.has(hiddenKey(n)));
  const [rows, setRows] = useState<Row[]>([]);
  const [texts, setTexts] = useState<Record<string, HeldNoteText | undefined>>({});
  // Each opening and each read has a number: an answer that is no longer the latest one is dropped.
  const opening = useRef(0);
  const reads = useRef(new Map<string, number>());
  useEffect(() => () => void (opening.current += 1), []);
  useEffect(() => {
    if (open) setRows((cur) => mergeHeld(cur, notes));
  }, [notes, open]);

  const plain = (title: string) => codeTitles(stripMarkdown(title), codes?.prefix ?? '', codes?.titles, t('md.item.unnamed'));
  const titleOf = (n: HeldNoteInfo) => (n.title === null ? t('cos.held.noTitle', { from: n.from ?? t('cos.inbox.unknown') }) : plain(n.title));

  const show = () => {
    opening.current += 1;
    setRows(notes.map((info) => ({ info, gone: false })));
    setTexts({});
    setOpen(true);
  };
  const close = () => {
    opening.current += 1;
    setOpen(false);
  };
  const requested = showRequest?.nonce;
  useEffect(() => {
    if (requested === undefined) return;
    if (notes.length > 0) show();
    onShowDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [requested]);
  const hide = () => {
    setHidden(hideHeld(orgId, shown));
    inputRef.current?.focus();
    onHidden?.();
  };
  const load = (id: string, again = false) => {
    const at = opening.current;
    const read = (reads.current.get(id) ?? 0) + 1;
    reads.current.set(id, read);
    if (again) setTexts((cur) => ({ ...cur, [id]: undefined }));
    const got = (res: HeldNoteText) => {
      if (at !== opening.current || reads.current.get(id) !== read) return;
      // Gone: the row stays with whatever text it already shows.
      if (res.kind === 'gone') setRows((cur) => cur.map((r) => (r.info.id === id ? { ...r, gone: true } : r)));
      else setTexts((cur) => ({ ...cur, [id]: res }));
    };
    void api()
      .readHeldNote(orgId, id)
      .then(got, () => got({ kind: 'unreadable' }));
  };
  // A link to an item or a topic in a note acts as in a message, with the dialog out of its way.
  const inNote = useMemo(
    () =>
      codes && {
        ...codes,
        onOpen: (code: string, title?: string) => {
          close();
          codes.onOpen(code, title);
        },
        onOpenDecision: (number: string, title: string) => {
          close();
          codes.onOpenDecision?.(number, title);
        },
        topics: codes.topics && {
          ...codes.topics,
          onGo: (slug: string, title: string) => {
            close();
            codes.topics?.onGo(slug, title);
          },
          onDetails: (slug: string, title: string) => {
            close();
            codes.topics?.onDetails(slug, title);
          },
        },
      },
    [codes],
  );

  const list: HeldNote[] = rows.map(({ info, gone }) => {
    const text = texts[info.id];
    const from = info.from ?? t('cos.inbox.unknown');
    return {
      id: info.id,
      title: titleOf(info),
      meta: info.since ? t('cos.held.fromSince', { from, date: since(info.since) }) : t('cos.held.from', { from }),
      // A note that went before its text came has nothing more to wait for.
      state: text && text.kind !== 'gone' ? text.kind : gone ? 'ready' : 'loading',
      body: text?.kind === 'ready' ? (
        <ItemCodeContext.Provider value={inNote}>
          <Markdown text={text.text} itemCodes />
        </ItemCodeContext.Provider>
      ) : undefined,
      cut: text?.kind === 'ready' && text.cut,
      gone,
    };
  });

  return (
    <>
      {shown.length > 0 && (
        <div className="held-line">
          <InboxBanner held className="held-line__text" text={shown.length === 1 ? t('cos.inbox.held.one', { title: titleOf(shown[0]) }) : t('cos.inbox.held.many', { count: shown.length })} onOpen={show} />
          <IconButton size="sm" label={t('cos.held.hide')} onClick={hide}>
            <Icon name="close" />
          </IconButton>
        </div>
      )}
      <HeldNotesDialog
        open={open}
        onClose={close}
        title={t('cos.held.title')}
        closeLabel={t('cos.held.close')}
        intro={t('cos.held.intro', { cosName, section: t('waiting.title') })}
        notes={list}
        onOpenNote={load}
        onRetry={(id) => load(id, true)}
        ask={closed ? undefined : { label: t('cos.held.ask', { cosName }), onAsk, disabledReason: blockedReason }}
        focusAfterAsk={inputRef}
        fallbackFocus={inputRef}
        labels={{ unreadable: t('cos.held.unreadable'), retry: t('activity.retry'), empty: t('cos.held.empty'), cut: t('cos.held.cut'), gone: t('cos.held.gone'), loading: t('loading') }}
      />
    </>
  );
}
