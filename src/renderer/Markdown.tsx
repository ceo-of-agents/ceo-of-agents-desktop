import { createContext, memo, useContext, useMemo, useRef, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { LinkButton, MarkdownBody, StreamingCaret, TopicLink } from '@ceo-of-agents/design-system';
import { parseChapterHref } from '../shared/chapters';
import { parseResultHref, RESULT_PREFIX } from '../shared/results';
import { ResultAnswerContext, ResultLink } from './AnswerResults';
import { api } from './api';
import { PictureGroupElement, PictureLinkElement, PictureRefsContext } from './AnswerPictures';
import { CopyButton } from './CopyButton';
import { codeBlockText } from './copy-logic';
import { PICTURE_GROUP_ELEMENT, PICTURE_LINK_ELEMENT, remarkPictures } from '../shared/pictures';
import { coaUrlTransform, ITEM_CODE_ELEMENT, parseCoaHref, remarkItemCodes } from './item-codes';
import { imageText, linkTitle, safeHref } from './markdown-safety';
import { t } from '../shared/strings';
import { useUiLanguage } from './ui-language';
import { remarkStreamCaret, STREAM_CARET_ELEMENT } from './stream-caret';
import { hastText, keepCellWhole } from './table-cells';
import { Check } from './icons';

// No rehype-raw: raw HTML in a message is shown as text, never run. Links open in the browser (https only);
// images are never loaded from the network. The pictures an agent's answer names (#272) are drawn from the app's copies (`AnswerPictures.tsx`).
function DefaultLink({ href, children }: { href?: string; children?: ReactNode }) {
  const safe = safeHref(href);
  if (!safe) return <span>{children}</span>;
  return (
    <a
      href={safe}
      title={linkTitle(safe)}
      onClick={(e) => {
        e.preventDefault();
        void api().openExternal(safe);
      }}
    >
      {children}
    </a>
  );
}

/** The elements of `remarkPictures`, for the answers that carry it. */
const pictureComponents = { [PICTURE_GROUP_ELEMENT]: PictureGroupElement, [PICTURE_LINK_ELEMENT]: PictureLinkElement };

export const components: Components = {
  ...pictureComponents,
  a: DefaultLink,
  img({ src, alt }) {
    const safe = safeHref(src);
    const text = imageText(alt, src);
    if (!safe) return <span>{text}</span>;
    return (
      <a
        href={safe}
        title={linkTitle(safe)}
        onClick={(e) => {
          e.preventDefault();
          void api().openExternal(safe);
        }}
      >
        {text}
      </a>
    );
  },
  // A code block gets a copy button that copies only the code (no fences, no language label).
  pre({ node, children, ...rest }) {
    return (
      <div className="code-block">
        <pre {...rest}>{children}</pre>
        <CopyButton className="code-copy" text={codeBlockText(hastText(node))} label={t('copy.code')} />
      </div>
    );
  },
  // A short one-word cell stays on one line.
  td({ node, children, ...rest }) {
    return (
      <td {...rest} className={keepCellWhole(hastText(node)) ? 'nowrap' : undefined}>
        {children}
      </td>
    );
  },
  th({ node, children, ...rest }) {
    return (
      <th {...rest} className={keepCellWhole(hastText(node)) ? 'nowrap' : undefined}>
        {children}
      </th>
    );
  },
};

/** Same as `components` but with no clickable element: for text inside a button, which cannot hold a link. */
const plainLinkComponents: Components = {
  a: ({ children }) => <span>{children}</span>,
  img: ({ src, alt }) => <span>{imageText(alt, src)}</span>,
};

// Only inline elements; a block element (heading, list, table, quote, paragraph) shows as its own text.
const INLINE_ELEMENTS = ['strong', 'em', 'code', 'del', 'a', 'img'];

interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: { href?: unknown };
  children?: HastNode[];
}

/** The title of a paragraph that is only a chapter link (the caret and blank text aside), else null: a topic marker not yet drawn as a divider. */
function loneChapterLink(node: HastNode | undefined): string | null {
  const rest = (node?.children ?? []).filter((c) => c.tagName !== STREAM_CARET_ELEMENT && !(c.type === 'text' && !c.value?.trim()));
  return rest.length === 1 && rest[0].tagName === 'a' && parseChapterHref(rest[0].properties?.href) ? hastText(rest[0]) : null;
}

/**
 * The org's pending-item codes in rendered text: provided around the chat only, so assistant messages (and nothing else) show a code
 * of this org (`prefix`) as a button that calls `onOpen(code)`. Without it, a code is plain text.
 */
export const ItemCodeContext = createContext<{
  prefix: string;
  /** A code, or a title link to that item (`title` is its link text, for the notice when the item is gone). */
  onOpen(code: string, title?: string): void;
  /** A title link to a decision record (`coa:decision/<number>`). */
  onOpenDecision?(number: string, title: string): void;
  /**
   * The chat's topics, for a chapter reference (`coa:chapter/<slug>`). Only the chief of staff chat sets it; elsewhere, and for a slug it does
   * not know, such a link shows as its text. `inChat`: slug to whether the topic has messages here.
   */
  topics?: { inChat: ReadonlyMap<string, boolean>; onGo(slug: string, title: string): void; onDetails(slug: string, title: string): void };
  /** The codes that are still on the org's pending list; null while that is not known. An item link or code that is not in it renders as a quiet "done" line. */
  pending?: ReadonlySet<string> | null;
  /** The title of each pending item by code: the visible text of a bare code (the code itself is never shown). */
  titles?: ReadonlyMap<string, string>;
} | null>(null);

/** A pending item that is no longer pending: muted text with a check, no button look, and a screen-reader note. */
function DoneItem({ children }: { children: ReactNode }) {
  return (
    <span className="item-done">
      <Check size={12} className="item-done-mark" aria-hidden="true" />
      {children}
      <span className="sr-only"> {t('chapters.item.done')}</span>
    </span>
  );
}

export const Markdown = memo(function Markdown({ text, itemCodes = false, caret = false }: { text: string; /** Only assistant messages set it: codes become buttons. */ itemCodes?: boolean; /** The text is still streaming: the caret follows its last word. */ caret?: boolean }) {
  useUiLanguage(); // memoized: re-render when the interface language changes
  const ctx = useContext(ItemCodeContext);
  const codes = itemCodes ? ctx : null;
  const prefix = codes?.prefix ?? '';
  // The latest callback, read at click time, so a new function each render never remounts the buttons (focus would be lost).
  const onOpen = useRef(codes?.onOpen);
  onOpen.current = codes?.onOpen;
  const onOpenDecision = useRef(codes?.onOpenDecision);
  onOpenDecision.current = codes?.onOpenDecision;
  const topics = useRef(codes?.topics);
  topics.current = codes?.topics;
  const pending = useRef(codes?.pending);
  pending.current = codes?.pending;
  const titles = useRef(codes?.titles);
  titles.current = codes?.titles;
  const active = !!codes;
  // Only inside an answer that declares results, with their preview on; elsewhere a result link is as any unknown one.
  const answerResults = useContext(ResultAnswerContext);
  const results = itemCodes && !!answerResults;
  // Only agents' answers that have pictures are given their references.
  const answerRefs = useContext(PictureRefsContext);
  const pictures = itemCodes ? answerRefs : null;
  const plugins = useMemo(
    () => [remarkGfm, ...(prefix ? [[remarkItemCodes, { prefix }] as never] : []), ...(pictures ? [[remarkPictures, { refs: pictures }] as never] : []), ...(caret ? [remarkStreamCaret] : [])],
    [prefix, pictures, caret],
  );
  const codeComps = useMemo<Components>(
    () =>
      active
        ? ({
            ...components,
            // A title link `[Title](coa:item/<code>)` or `[Summary](coa:decision/<number>)`: only the title shows, as a button
            // (never an <a href>); any other target falls back to the normal link rule (https only, else plain text).
            a(props) {
              const link = parseCoaHref(props.href, prefix);
              if (!link) return <DefaultLink {...props} />;
              const title = hastText(props.node).trim();
              if (link.kind === 'chapter') {
                // A reference to a topic: the link goes to it in the chat, the button after it reads its details.
                const here = topics.current?.inChat.get(link.slug);
                if (here === undefined) return <span>{props.children}</span>;
                const name = title || t('topic.label');
                return (
                  <TopicLink
                    title={name}
                    tooltip={t('topic.goTo')}
                    onClick={() => topics.current?.onGo(link.slug, title)}
                    onDetails={() => topics.current?.onDetails(link.slug, title)}
                    detailsLabel={t('topic.detailsOf', { title: name })}
                    detailsTooltip={t('topic.details')}
                    unavailableReason={here ? undefined : t('topic.notHere')}
                  />
                );
              }
              if (pending.current && link.kind === 'item' && !pending.current.has(link.code)) return <DoneItem>{props.children}</DoneItem>;
              const label = title || (link.kind === 'item' ? titles.current?.get(link.code) || t('md.item.unnamed') : t('md.decision.unnamed'));
              return (
                <LinkButton
                  type="button"
                  variant="reference"
                  className="item-code item-title"
                  onClick={() => (link.kind === 'item' ? onOpen.current?.(link.code, title || undefined) : onOpenDecision.current?.(link.number, label))}
                >
                  {title ? props.children : label}
                </LinkButton>
              );
            },
            // A button, never an <a href>: it does not go through openExternal and needs no safe-link check.
            // Its text is the item's title, never the code; a code with no matching item shows a neutral word.
            [ITEM_CODE_ELEMENT]: ({ code }: { code?: string }) => {
              const name = code ? titles.current?.get(code) : undefined;
              if (pending.current && code && !pending.current.has(code)) return <DoneItem>{t('md.item.unnamed')}</DoneItem>;
              if (!name) return <span>{t('md.item.unnamed')}</span>;
              return (
                <LinkButton type="button" variant="reference" className="item-code item-title" onClick={() => code && onOpen.current?.(code, name)}>
                  {name}
                </LinkButton>
              );
            },
          } as Components)
        : components,
    [prefix, active],
  );
  const comps = useMemo<Components>(() => {
    if (!results) return codeComps;
    const Anchor = (codeComps.a ?? DefaultLink) as (props: { href?: string; children?: ReactNode }) => ReactNode;
    return { ...codeComps, a: (props) => (props.href && parseResultHref(props.href) !== null ? <ResultLink href={props.href}>{props.children}</ResultLink> : <Anchor {...props} />) };
  }, [codeComps, results]);
  // While the reply streams, a paragraph that is only a chapter link is a topic marker on its way to becoming a divider: text only, no buttons.
  const withCaret = useMemo<Components>(
    () =>
      caret
        ? ({
            ...comps,
            p({ node, children, ...rest }) {
              const marker = loneChapterLink(node as HastNode | undefined);
              if (marker === null) return <p {...rest}>{children}</p>;
              const last = (node as HastNode).children?.some((c) => c.tagName === STREAM_CARET_ELEMENT);
              return (
                <p {...rest}>
                  <span>{marker}</span>
                  {last && <StreamingCaret className="stream-caret" />}
                </p>
              );
            },
            [STREAM_CARET_ELEMENT]: () => <StreamingCaret className="stream-caret" />,
          } as Components)
        : comps,
    [comps, caret],
  );
  const urlTransform = useMemo(() => {
    const coa = active ? coaUrlTransform(prefix) : undefined;
    if (!results) return coa;
    return (url: string, key: string) => (key === 'href' && url.startsWith(RESULT_PREFIX) ? url : coa ? coa(url, key) : defaultUrlTransform(url));
  }, [active, prefix, results]);
  return (
    <ReactMarkdown remarkPlugins={plugins} components={withCaret} urlTransform={urlTransform}>
      {text}
    </ReactMarkdown>
  );
});

/** For one-line and short items (side panel, tabs, titles): inline Markdown only, same safe links and images as the chat.
 * `noLinks` is for text inside a button: links show as their text. */
export const InlineMarkdown = memo(function InlineMarkdown({ text, noLinks }: { text: string; noLinks?: boolean }) {
  return (
    <span className="imd">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={noLinks ? plainLinkComponents : components} allowedElements={INLINE_ELEMENTS} unwrapDisallowed>
        {text}
      </ReactMarkdown>
    </span>
  );
});

/** Short text inside a line (a card title or body, a focus view title): the chat's safe rendering in the design system's inline look. An item or decision link is a reference button (when an `ItemCodeContext` is provided, else its title only). */
export function InlineBody({ text }: { text: string }) {
  return (
    <MarkdownBody inline>
      <Markdown text={text} itemCodes />
    </MarkdownBody>
  );
}
