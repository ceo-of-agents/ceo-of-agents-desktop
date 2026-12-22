// Which tips apply to the org now, and dismissals. Dismissals and the off switch live in the app's per-org settings file
// (<dataDir>/orgs/<orgId>/settings.json, see settings.ts), never in the hq; `tips.show` and `tips.dismissed` of the hq's org.yaml
// are honored too (read only).
import fs from 'node:fs';
import path from 'node:path';
import { loadHq } from '../hq/read';
import type { TipsRead } from '../../shared/types';
import type { SettingsStore } from '../settings';
import { appTips } from './app-tips';
import { gatherFacts, readOrgTipsKey } from './facts';
import type { PluginTipsSource } from './plugin-tips';
import { selectTips, standingTip, tipDone, type TipView } from './tips';

export interface TipsServiceDeps {
  settings: SettingsStore;
  plugin: PluginTipsSource;
  now?: () => Date;
}

export class TipsService {
  constructor(private readonly d: TipsServiceDeps) {}

  /** The first tip that applies to this org now, or null. */
  async current(orgId: string, hqPath: string): Promise<TipView | null> {
    return (await this.list(orgId, hqPath))?.tips[0] ?? null;
  }

  /** What the tip box needs to know (see `TipsRead`); null when the hq could not be read (org.yaml missing, or caught half-written), which says nothing about the tips. Never throws. */
  async list(orgId: string, hqPath: string): Promise<TipsRead | null> {
    const off: TipsRead = { off: true, tips: [], standing: [], done: [], dismissed: [] };
    try {
      if (!this.d.settings.tipsOn(orgId)) return off;
      let orgYaml = '';
      try {
        orgYaml = fs.readFileSync(path.join(hqPath, 'org.yaml'), 'utf8');
      } catch {
        return null;
      }
      const hqKey = readOrgTipsKey(orgYaml);
      if (!hqKey.show) return off;
      const hq = loadHq(hqPath);
      if (!hq.orgReadable) return null;
      const plugin = await this.d.plugin.get();
      const facts = gatherFacts(hqPath, hq, plugin.version, this.d.now?.());
      const dismissed = new Set([...this.d.settings.tipsDismissed(orgId), ...hqKey.dismissed]);
      const all = [...plugin.tips, ...appTips()];
      return {
        off: false,
        tips: selectTips(all, facts, dismissed),
        standing: selectTips(all.map(standingTip), facts, dismissed),
        done: all.filter((x) => tipDone(x, facts)).map((x) => x.id),
        dismissed: [...dismissed],
      };
    } catch {
      return null;
    }
  }

  dismiss(orgId: string, tipId: string): void {
    this.d.settings.dismissTip(orgId, tipId);
  }
}
