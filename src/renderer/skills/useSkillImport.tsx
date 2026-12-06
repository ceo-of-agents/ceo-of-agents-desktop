import { useState } from 'react';
import { api } from '../api';
import { ipcReason } from '../logic';
import { ConnectDialog } from './ConnectDialog';
import { DoneDialog, LinkDialog, PickDialog, type DoneInfo, type StagedImport } from './ImportDialogs';
import { candidateSelectable, importReasonText, type Notify } from './skills-logic';
import type { SkillsData } from './useSkillsData';

export const pendingKey = (name: string): string => `personal-pending|${name}`;

/**
 * The import flow shared by the Skills view and the create-org done screen: a folder or a link, the checklist, the summary
 * ("N added, not connected yet") and the connect queue. Imports land in the waiting list; nothing is connected until the user chooses.
 */
export function useSkillImport(data: SkillsData, onNotify: Notify, beforeConnect?: () => Promise<boolean>) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [staged, setStaged] = useState<StagedImport | null>(null);
  const [done, setDone] = useState<DoneInfo | null>(null);
  /** Skills waiting to be connected one after the other (keys). */
  const [queue, setQueue] = useState<string[]>([]);
  const [connectKey, setConnectKey] = useState<string | null>(null);

  const finishImport = (info: DoneInfo) => {
    setStaged(null);
    setLinkOpen(false);
    setDone(info);
    data.reloadSource('personal-pending');
  };
  const importFolder = async () => {
    try {
      const r = await api().importSkillsFromFolder();
      if (!r.ok) {
        if (r.reason !== 'canceled') onNotify(importReasonText(r.reason));
        return;
      }
      // One skill that can be added needs no checklist.
      if (r.candidates.length === 1 && candidateSelectable(r.candidates[0])) {
        const c = await api().commitSkillImport(r.stage, [r.candidates[0].id]);
        if (c.ok) finishImport({ added: c.added, skipped: c.skipped });
        else onNotify(importReasonText(c.reason));
      } else setStaged({ stage: r.stage, label: r.origin.label, kind: 'folder', candidates: r.candidates });
    } catch (e) {
      onNotify(ipcReason(e));
    }
  };
  const cancelStaged = () => {
    if (staged) void api().cancelSkillImport(staged.stage).catch(() => undefined);
    setStaged(null);
  };
  /** Connect these skills one after the other, by key (`<source id>|<folder>`). */
  const startConnectKeys = async (keys: string[]) => {
    // The create-org done screen registers the new org first so the dialog can offer its roles.
    if (beforeConnect && !(await beforeConnect())) return;
    setDone(null);
    setQueue(keys);
    setConnectKey(keys.length ? keys[0] : null);
  };
  const startConnectQueue = (names: string[]) => void startConnectKeys(names.map(pendingKey));
  const closeConnect = () => {
    const rest = queue.slice(1);
    setQueue(rest);
    setConnectKey(rest.length ? rest[0] : null);
  };

  return {
    linkOpen,
    openLink: () => setLinkOpen(true),
    closeLink: () => setLinkOpen(false),
    staged,
    setStaged,
    done,
    closeDone: () => setDone(null),
    connectKey,
    setConnectKey,
    importFolder,
    finishImport,
    cancelStaged,
    startConnectQueue,
    startConnectKeys,
    closeConnect,
  };
}

export type SkillImport = ReturnType<typeof useSkillImport>;

/** The dialogs of the import flow, in the order a user meets them. */
export function SkillImportDialogs({ imp, data, onNotify, onCreateOrg }: { imp: SkillImport; data: SkillsData; onNotify: Notify; onCreateOrg(): void }) {
  const connectItem = imp.connectKey ? data.items.find((i) => i.key === imp.connectKey) : undefined;
  return (
    <>
      {connectItem && <ConnectDialog key={connectItem.key} item={connectItem} data={data} onClose={imp.closeConnect} onNotify={onNotify} onCreateOrg={onCreateOrg} />}
      {imp.linkOpen && (
        <LinkDialog
          onClose={imp.closeLink}
          onStaged={(st) => {
            imp.closeLink();
            imp.setStaged(st);
          }}
        />
      )}
      {imp.staged && <PickDialog staged={imp.staged} onCancel={imp.cancelStaged} onDone={imp.finishImport} />}
      {imp.done && <DoneDialog info={imp.done} onClose={imp.closeDone} onConnect={imp.startConnectQueue} />}
    </>
  );
}
