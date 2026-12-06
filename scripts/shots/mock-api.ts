// A full CoaApi backed by a scene (see scenes.ts). Reads return the scene's data; writes are no-ops that resolve.
// Typed against src/shared/types.ts: a change of the contract shows up here as a type error.
import type { AboutInfo, AppEvent, CoaApi, ConnectorsInfo, OrgChart, OrgChartLive, OrgView, PermissionRules, ThreadId, ThreadInfo } from '../../src/shared/types';
import type { Scene } from './scenes';
import { EMPTY_FACTS } from '../../src/shared/setup';
import { SETUP_DATA_SAMPLE } from './setup-sample';

const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

/** The mock plus `emit`: a scene's `emit` step sends one more event to the renderer after the steps before it. */
export type MockApi = CoaApi & { emit(event: AppEvent): void };

export function createMockApi(scene: Scene, eventDelayMs = 500): MockApi {
  const s = scene.state;
  const listeners = new Set<(event: AppEvent) => void>();
  let scheduled = false;

  const schedule = () => {
    if (scheduled || !scene.events?.length) return;
    scheduled = true;
    setTimeout(() => {
      for (const e of scene.events ?? []) for (const l of [...listeners]) l(e);
    }, eventDelayMs);
  };

  const view = (orgId: string): OrgView | null => s.views[orgId] ?? null;
  const stub = (orgId: string, threadId: ThreadId): ThreadInfo => ({
    orgId, threadId, busy: false, handoffsWaiting: 0, title: '', speaker: '', entries: [], streaming: '',
  });
  const done = () => Promise.resolve();
  const rulesOf = (orgId: string): PermissionRules => s.rules?.[orgId] ?? { hqAllow: [], savedAllow: [], deny: [] };
  const emptyConnectors: ConnectorsInfo = {
    departments: [], forbidden: [], forbiddenLocal: [], forbiddenProblems: [], forbiddenWarnings: [], available: [], notGrantable: [], local: [],
    session: { started: false, loaded: [], keptOut: [], claudeAiOff: false, forbiddenRules: [], mcpLocked: false }, error: null,
  };
  const defaultAbout = (orgId: string): AboutInfo => ({
    appVersion: '0.1.0', claudeVersion: s.prereq.claude.version, claudeRange: s.prereq.claude.range, pluginInstalled: s.prereq.plugin?.installed ?? null,
    pluginLatest: s.prereq.plugin?.latest ?? null, pluginSource: s.prereq.plugin?.source ?? null, pluginBundled: s.prereq.plugin?.bundledVersion ?? null, frameworkVersion: view(orgId)?.frameworkVersion ?? null, hqPath: `/tmp/${orgId}-hq`,
  });

  const api: MockApi = {
    emit: (event) => {
      for (const l of [...listeners]) l(event);
    },
    listOrgs: () => (s.hang?.listOrgs ? never() : Promise.resolve({ orgs: s.orgs, activeOrgId: s.activeOrgId })),
    getUsage: () => Promise.resolve(s.usage ?? null),
    refreshUsage: () => Promise.resolve('ok' as const),
    openOrgDialog: () => Promise.resolve(null),
    activateOrg: (orgId) => (s.hang?.activateOrg ? never() : Promise.resolve(view(orgId))),
    getOrgView: (orgId) => Promise.resolve(view(orgId)),
    getOrgChart: (orgId) => Promise.resolve(s.charts?.[orgId] ?? never<{ chart: OrgChart; live: OrgChartLive }>()),
    getThread: (orgId, threadId) => Promise.resolve(s.threads[`${orgId}|${threadId}`] ?? stub(orgId, threadId)),
    send: done,
    runCommand: () => Promise.resolve(false),
    cancelCommand: done,
    withdrawQueued: () => Promise.resolve(null),
    getImage: (_orgId, id) => Promise.resolve(s.images?.[id] ?? null),
    getOrgIcon: (orgId) => Promise.resolve(s.orgIcons?.[orgId] ?? null),
    pickOrgIcon: () => Promise.resolve(null),
    saveOrgIcon: () => Promise.resolve({ ok: true }),
    removeOrgIcon: () => Promise.resolve({ ok: true }),
    getLooks: () => Promise.resolve(null),
    saveLook: () => Promise.resolve({ ok: true as const }),
    resetLook: () => Promise.resolve({ ok: true as const }),
    pickPictureSource: () => Promise.resolve(null),
    savePicture: () => Promise.resolve({ ok: true as const }),
    removePicture: () => Promise.resolve({ ok: true }),
    getLookPicture: () => Promise.resolve(null),
    listTabs: (orgId) => Promise.resolve(s.tabs[orgId] ?? []),
    closeTab: done,
    startTab: (orgId, agent) => Promise.reject(new Error(`mock: startTab(${orgId}, ${agent}) is not available`)),
    handOver: done,
    respondPermission: done,
    answerQuestion: () => Promise.resolve(true),
    checkPrereqs: () => Promise.resolve(s.prereq),
    signIn: done,
    cancelSignIn: done,
    installPlugin: done,
    getAppUpdate: () => Promise.resolve({ state: 'idle', current: '0.0.0', latest: null, error: null }),
    updateApp: done,
    updateOrg: done,
    openTerminal: done,
    getHealth: () => Promise.resolve(s.health),
    retryPush: done,
    newSession: () => Promise.resolve(true),
    cleanUpIgnoredRules: () => Promise.resolve(0),
    stopLeftoverProcess: () => Promise.resolve(true),
    sync: done,
    setThreadRun: (orgId, threadId) => Promise.resolve(s.threads[`${orgId}|${threadId}`] ?? null),
    getTips: () => Promise.resolve(s.tip ? [s.tip] : []),
    dismissTip: done,
    getSettings: (orgId) => Promise.resolve(s.settingsByOrg?.[orgId] ?? s.settings),
    setSettings: (orgId) => Promise.resolve(s.settingsByOrg?.[orgId] ?? s.settings),
    applySettings: done,
    getPermissionRules: (orgId) => Promise.resolve(rulesOf(orgId)),
    removeSavedRule: (orgId, rule) => {
      const r = rulesOf(orgId);
      return Promise.resolve({ ...r, savedAllow: r.savedAllow.filter((x) => x.rule !== rule) });
    },
    getAbout: (orgId) => Promise.resolve(s.about?.[orgId] ?? defaultAbout(orgId)),
    addConnector: () => Promise.resolve({ ok: true, restart: 'done' }),
    removeConnector: () => Promise.resolve({ ok: true, restart: 'done' }),
    signInConnector: () => Promise.resolve({ ok: true, restart: 'done' }),
    getConnectors: (orgId) => Promise.resolve(s.connectors?.[orgId] ?? emptyConnectors),
    readDecision: () => Promise.resolve(null),
    listSkillSources: () => Promise.resolve(s.skills?.sources ?? []),
    listSkills: (sourceId) => Promise.resolve(s.skills?.bySource[sourceId] ?? { sourceId, skills: [] }),
    getSkill: (sourceId, name) => Promise.resolve(s.skills?.details?.[`${sourceId}|${name}`] ?? null),
    readSkillFile: () => Promise.resolve({ ok: false, reason: 'notFound' }),
    readSkillFileForEdit: (sourceId, name, relPath) => Promise.resolve(s.skills?.editFiles?.[`${sourceId}|${name}|${relPath}`] ?? { ok: false, error: 'notFound' }),
    saveSkillFile: () => Promise.resolve({ ok: true, version: 'mock' }),
    writeNewSkill: (req) => Promise.resolve({ ok: true, name: req.name }),
    getSkillsAccount: () => Promise.resolve(s.skills?.account ?? { ok: false, reason: 'not-signed-in' }),
    getOrgSkills: (orgId) => Promise.resolve(s.skills?.orgs?.[orgId] ?? { orgId, closed: false, fileExists: false, fileProblem: null, problems: [], roles: [], drafts: [], copies: [], unassigned: [], off: [] }),
    connectSkill: () => Promise.resolve({ ok: false, reason: 'unknownOrg' }),
    disconnectSkill: () => Promise.resolve({ ok: false, reason: 'unknownOrg' }),
    addDraftToOrg: () => Promise.resolve({ ok: false, reason: 'unknownOrg' }),
    deleteDraftFromOrg: () => Promise.resolve({ ok: false, reason: 'unknownOrg' }),
    revealSkill: () => Promise.resolve({ ok: true }),
    getRequiredPlugins: () => Promise.resolve([]),
    setPluginEnabled: (_id, enabled) => Promise.resolve({ ok: true, enabled }),
    deletePendingSkill: () => Promise.resolve({ ok: true }),
    setRoleSkillMode: () => Promise.resolve({ ok: false, reason: 'unknownOrg' }),
    applySkillConnections: () => Promise.resolve([]),
    fixSkillDrift: () => Promise.resolve({ ok: false, reason: 'unknownOrg' }),
    runSkillCheck: () => never(),
    allowSkillAnyway: () => Promise.resolve({ ok: false, reason: 'notFailed' }),
    importSkillsFromFolder: () => Promise.resolve(s.skills?.importStage ?? { ok: false, reason: 'canceled' }),
    importSkillsFromLink: () => Promise.resolve(s.skills?.importStage ?? { ok: false, reason: 'notFound' }),
    commitSkillImport: (_stage, ids) => Promise.resolve({ ok: true, added: ids.map((name) => ({ name, accountProblems: [] })), skipped: [] }),
    cancelSkillImport: done,
    getDiscover: () => Promise.resolve(s.skills?.discover ?? { directories: [], results: [] }),
    addDiscoveredSkill: () => Promise.resolve({ ok: false, reason: 'unknownResult' }),
    openExternal: done,
    setupData: () => Promise.resolve(s.setup?.dataError ? { error: s.setup.dataError } : SETUP_DATA_SAMPLE),
    pickNotesFolder: () => Promise.resolve({ path: '/Users/me/Notes', ok: true }),
    pickSetupFolder: () => Promise.resolve(s.setup?.pick ?? { path: '/Users/me/Orgs/acme-hq', ok: true, entries: [] }),
    startSetup: () => Promise.resolve({ runId: 'r1' }),
    sendSetup: done,
    stopSetup: done,
    finishSetup: () => Promise.resolve(null),
    getSetupThread: (runId) => Promise.resolve(s.threads[`setup|setup:${runId}`] ?? stub('setup', `setup:${runId}`)),
    getSetupState: (runId) => Promise.resolve({ runId, busy: false, exited: false, hqReady: false, facts: EMPTY_FACTS, answersFile: '/tmp/coa-setup-x/answers.yaml', error: null }),
    setWaitingFocusAvailable: done,
    getDispatches: (orgId) => Promise.resolve(s.dispatches?.[orgId] ?? []),
    ackDispatches: done,
    onEvent: (listener) => {
      listeners.add(listener);
      schedule();
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return api;
}
