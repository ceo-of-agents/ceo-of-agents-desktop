// What the side area shows of a result, by the kind of its content.
import { memo, useMemo } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { MarkdownBody } from '@ceo-of-agents/design-system';
import { resultKey } from '../shared/results';
import { components } from './Markdown';
import type { ResultShownContent } from './result-content-store';
import { ResultPage, type ResultPagePlace } from './ResultPage';

export function ResultBody({ content, title, page, wide }: { content: ResultShownContent; title: string; page?: ResultPagePlace; /** Full screen: a wide table may grow past the column. */ wide?: boolean }) {
  switch (content.kind) {
    case 'document':
      return <ResultDocument text={content.text} pictures={content.pictures} wide={wide} />;
    case 'picture':
      return <ResultPicture src={content.dataUrl} alt={title} width={content.width} height={content.height} />;
    case 'page':
      return page ? <ResultPage {...page} /> : null;
  }
}

export function ResultPicture({ src, alt, width, height, description, backing }: { src: string; alt: string; width?: number; height?: number; description?: string; backing?: 'dark' | 'light' }) {
  return (
    <figure className={backing ? `result-picture result-picture--${backing}` : 'result-picture'}>
      <img src={src} alt={description ?? alt} width={width} height={height} draggable={false} />
      {description && <figcaption aria-hidden="true">{description}</figcaption>}
    </figure>
  );
}

/**
 * A document, with the chat's safe Markdown: https links only, no raw HTML. Its pictures are the `data:` URLs that came with it,
 * never loaded from a path or the network; one that could not be read shows its description.
 */
const ResultDocument = memo(function ResultDocument({ text, pictures, wide }: { text: string; pictures: ReadonlyArray<{ src: string; dataUrl: string | null }>; wide?: boolean }) {
  const own = useMemo<Components>(() => {
    // The renderer percent-encodes a path the main process gives as written.
    const byPath = new Map(pictures.map((p) => [resultKey(p.src), p.dataUrl]));
    return {
      ...components,
      img({ src, alt }) {
        const url = byPath.get(resultKey(src ?? ''));
        return url ? <img src={url} alt={alt ?? ''} draggable={false} /> : <span>{alt}</span>;
      },
    };
  }, [pictures]);
  return (
    <MarkdownBody wideTables={wide}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={own} urlTransform={(url, key) => (key === 'src' ? url : defaultUrlTransform(url))}>
        {text}
      </ReactMarkdown>
    </MarkdownBody>
  );
});
