// A throwaway hq with invented streams, for the stream tests.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const TODAY = '2026-03-10';

export interface Hq {
  tmp: string;
  hq: string;
  put: (rel: string, text: string) => void;
  get: (rel: string) => string;
  has: (rel: string) => boolean;
  remove: () => void;
}

export function tempHq(): Hq {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coa-streams-')));
  const hq = path.join(tmp, 'hq');
  fs.mkdirSync(hq);
  return {
    tmp,
    hq,
    put: (rel, text) => {
      const file = path.join(hq, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    },
    get: (rel) => fs.readFileSync(path.join(hq, rel), 'utf8'),
    has: (rel) => fs.existsSync(path.join(hq, rel)),
    remove: () => fs.rmSync(tmp, { recursive: true, force: true }),
  };
}

export const page = (title: string, over: Record<string, string> = {}): string => {
  const fields: Record<string, string> = {
    schema: 'stream/1',
    title,
    status: 'open',
    question: `Is ${title.toLowerCase()} settled?`,
    about: `What belongs to ${title.toLowerCase()}.`,
    line: 'Not yet; you asked for a second quote.',
    line_as_of: '2026-03-04',
    keywords: '[supplier, quote]',
    opened: '2026-02-16',
    updated: '2026-03-04',
    ...over,
  };
  return `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}\n`).join('')}---\n\n# ${title}\n`;
};

export const diary = (title: string, ...lines: string[]): string => `# Events: ${title}\n\nNewest first, one line per event.\n\n${lines.length ? lines.join('\n') : '- none'}\n`;

export const openRow = (title: string, slug: string): string => `- [${title}](${slug}/stream.md): Is ${title.toLowerCase()} settled? | What belongs to ${title.toLowerCase()}. | supplier, quote`;

export const index = (open: string[], closed: string[] = []): string =>
  `# Streams\n\nThe subjects that go on for weeks, one folder each.\n\nLast proposals: none\n\n## Open\n\n${(open.length ? open : ['- none']).join('\n')}\n\n## Closed\n\n${(closed.length ? closed : ['- none']).join('\n')}\n`;

export const record = (n: string, title: string, date: string, summary = ''): string => `# ${n}. ${title}\n\n- Date: ${date}\n${summary ? `- Summary: ${summary}\n` : ''}- Stream: none\n\n## Context\n\nText.\n`;

/** A `state.md`; `over` replaces frontmatter fields. */
export const stateFile = (title: string, over: Record<string, string>, sections: Record<string, string[]>): string => {
  const fields = { schema: 'stream-state/1', as_of: '2026-03-04', ...over };
  const body = Object.entries(sections).map(([name, lines]) => `## ${name}\n\n${lines.map((l) => `${l}\n`).join('')}`);
  return `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}\n`).join('')}---\n\n# State: ${title}\n\n${body.join('\n')}`;
};
