// Files around the composer: the chips waiting in the box, and the ones shown with a user message. The package's attachment chips.
import { AttachmentList, FileAttachment } from '@ceo-of-agents/design-system';
import { fileKind, sizeText } from '../shared/attachments';
import { t } from '../shared/strings';
import type { ThreadFileRef } from '../shared/types';
import type { DraftFile } from './composer-files';
import { api } from './api';

/** The chips of the files waiting in the composer box, each with a remove button. They go inside an `AttachmentList`. */
export function ComposerFileItems({ files, onRemove }: { files: DraftFile[]; onRemove(key: string): void }) {
  return (
    <>
      {files.map((f) => (
        <FileAttachment key={f.key} name={f.attachment.name} mimeType={f.attachment.mediaType || undefined} size={sizeText(f.attachment.data.byteLength)} removeLabel={t('composer.removeFile', { name: f.attachment.name })} onRemove={() => onRemove(f.key)} />
      ))}
    </>
  );
}

/** The files of a user message, above its text: each chip opens the file with the system. */
export function MessageFiles({ orgId, files }: { orgId: string; files: ThreadFileRef[] }) {
  return (
    <AttachmentList label={t('composer.attachedFiles')}>
      {files.map((f, i) => (
        <FileAttachment key={`${f.id}-${i}`} name={f.name} openLabel={t('files.open', { name: f.name })} onOpen={() => void api().openFile(orgId, { id: f.id, name: f.name }).catch(() => false)} />
      ))}
    </AttachmentList>
  );
}

/** True when one of the files is a video: the composer then says the agent cannot watch it. */
export function hasVideo(files: DraftFile[]): boolean {
  return files.some((f) => fileKind(f.attachment.name, f.attachment.mediaType) === 'video');
}

/** The note under the composer for a video: names the one who cannot watch it; with no name (an empty one), plain wording without a name. */
export function videoHintText(name: string): string {
  const who = name.trim();
  return who ? t('composer.videoHint', { agent: who }) : t('composer.videoHintNoName');
}
