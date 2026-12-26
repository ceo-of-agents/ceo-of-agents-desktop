// The About section: versions of the app, Claude Code, the plugin and the org, from what the app already knows.
import type { AboutInfo, PluginStatus, PrereqStatus } from '../../shared/types';
import { RESULT_PAGES_IN_PANEL, resultPagesSupported, SCHEDULED_CREATE, SCHEDULED_SECTION } from '../config';

export interface AboutInput {
  appVersion: string;
  /** The last prerequisite check, null before the first one. */
  prereq: PrereqStatus | null;
  /** The plugin status last read for this org, null when never read. */
  plugin: PluginStatus | null;
  /** framework_version in the org's org.yaml. */
  frameworkVersion: string | null;
  hqPath: string;
  /** `resultPreviewEnabled`; absent = off. */
  resultPreview?: boolean;
  platform?: NodeJS.Platform;
}

/** Pure. Anything not known is null (the window shows "Unknown"); nothing here reaches the network. */
export function buildAbout(i: AboutInput): AboutInfo {
  const claude = i.prereq?.claude;
  return {
    appVersion: i.appVersion,
    claudeVersion: claude?.version ?? null,
    claudeRange: claude?.range || null,
    pluginInstalled: i.plugin?.installed ?? null,
    pluginLatest: i.plugin?.latest ?? null,
    pluginSource: i.plugin?.source ?? null,
    pluginBundled: i.plugin?.bundledVersion ?? null,
    frameworkVersion: i.frameworkVersion,
    hqPath: i.hqPath,
    scheduledSection: SCHEDULED_SECTION,
    scheduledCreate: SCHEDULED_SECTION && SCHEDULED_CREATE,
    ...(i.resultPreview ? { resultPreview: true, resultPages: RESULT_PAGES_IN_PANEL && resultPagesSupported(i.platform ?? process.platform) } : {}),
  };
}
