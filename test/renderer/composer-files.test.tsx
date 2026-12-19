import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ComposerFileItems, MessageFiles, hasVideo, videoHintText } from '../../src/renderer/ComposerFiles';
import { draftBytes, draftFiles, splitFiles, type DraftFile } from '../../src/renderer/composer-files';
import { t } from '../../src/shared/strings';

const draft = (key: string, name: string, type: string, size = 2048): DraftFile => ({ key, attachment: { name, mediaType: type, data: new Uint8Array(size) } });

describe('splitFiles', () => {
  it('sends PNG, JPEG, GIF and WebP as images and everything else, other image types included, as files', () => {
    const r = splitFiles([{ type: 'image/png' }, { type: 'application/pdf' }, { type: 'image/svg+xml' }, { type: 'video/mp4' }, { type: '' }, { type: 'image/webp' }]);
    expect(r.images.map((f) => f.type)).toEqual(['image/png', 'image/webp']);
    expect(r.others).toHaveLength(4);
  });
});

describe('ComposerFileItems', () => {
  it('shows one chip per file with its name and a remove button', () => {
    const html = renderToStaticMarkup(<ComposerFileItems files={[draft('f1', 'report.pdf', 'application/pdf'), draft('f2', 'clip.mp4', 'video/mp4', 3 * 1024 * 1024)]} onRemove={() => undefined} />);
    expect(html).toContain('report.pdf');
    expect(html).toContain('clip.mp4');
    expect(html).toContain('3 MB');
    expect(html).toContain(`aria-label="${t('composer.removeFile', { name: 'clip.mp4' })}"`);
    expect(html.match(/<button/g)).toHaveLength(2);
  });
  it('nothing for no files', () => {
    expect(renderToStaticMarkup(<ComposerFileItems files={[]} onRemove={() => undefined} />)).toBe('');
  });
  it('hasVideo tells when the video hint is due', () => {
    expect(hasVideo([draft('a', 'a.pdf', 'application/pdf')])).toBe(false);
    expect(hasVideo([draft('a', 'a.pdf', 'application/pdf'), draft('b', 'x.mov', '')])).toBe(true);
    expect(t('composer.videoHint', { agent: 'Ada' })).toBe("Ada can't watch videos. It gets the file and can use tools on it, for example to pull out frames.");
  });
});

describe('videoHintText', () => {
  it('names who cannot watch the video', () => {
    expect(videoHintText('Ada')).toBe("Ada can't watch videos. It gets the file and can use tools on it, for example to pull out frames.");
  });
  it('never renders an empty name: no name (empty or blank) gives plain wording', () => {
    for (const name of ['', '   ']) {
      const text = videoHintText(name);
      expect(text).toBe("This chat can't watch videos. It gets the file and can use tools on it, for example to pull out frames.");
      expect(text.startsWith(' ')).toBe(false);
    }
  });
});

describe('MessageFiles', () => {
  it('shows the files of a sent message as chips that open, without a remove button', () => {
    const html = renderToStaticMarkup(<MessageFiles orgId="o1" files={[{ id: 'a'.repeat(64), name: 'notes.docx', size: 4096, kind: 'other' }]} />);
    expect(html).toContain('notes.docx');
    expect(html).toContain(`aria-label="${t('files.open', { name: 'notes.docx' })}"`);
    expect(html).not.toContain('composer.removeFile');
    expect(html.match(/<button/g)).toHaveLength(1);
  });
});

describe('draftFiles', () => {
  it('keeps files per chat, frees a chat or an org', () => {
    const a = [draft('a', 'a.txt', 'text/plain', 10)];
    draftFiles.set('o1|cos', a);
    draftFiles.set('o1|tab:1', a);
    draftFiles.set('o2|cos', a);
    expect(draftFiles.get('o1|cos')).toBe(a);
    expect(draftBytes(a)).toBe(10);
    draftFiles.delete('o1|cos');
    expect(draftFiles.get('o1|cos')).toEqual([]);
    draftFiles.deleteOrg('o1');
    expect(draftFiles.size()).toBe(1);
    draftFiles.set('o2|cos', []);
    expect(draftFiles.size()).toBe(0);
  });
});
