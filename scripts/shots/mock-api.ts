// A full CoaApi backed by a scene (see scenes.ts). Reads return the scene's data; writes are no-ops that resolve.
// Typed against src/shared/types.ts: a change of the contract shows up here as a type error.
import type { AboutInfo, AppEvent, CoaApi, ConnectorsInfo, OrgChart, OrgChartLive, OrgView, PermissionRules, ThreadId, ThreadInfo } from '../../src/shared/types';
import { SAMPLE_MODELS, type Scene } from './scenes';
import { validateRule } from '../../src/main/claude/rules';
import { composeDescription } from '../../src/shared/skills-edit';
import type { ConnectResult, SkillView } from '../../src/shared/skills-api';
import { EMPTY_FACTS } from '../../src/shared/setup';
import { EMPTY_STREAM_FIND } from '../../src/shared/streams';
import { SETUP_DATA_SAMPLE } from './setup-sample';
import type { TrialState } from '../../src/shared/scheduled-trial';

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

  const swapResults = (from: Scene['state']['results'], key: string) => {
    const next = from?.[key];
    if (next && s.results) s.results[key] = next;
  };

  const view = (orgId: string): OrgView | null => s.views[orgId] ?? null;
  const stub = (orgId: string, threadId: ThreadId): ThreadInfo => ({
    orgId, threadId, busy: false, handoffsWaiting: 0, title: '', speaker: '', entries: [], streaming: '',
  });
  const done = () => Promise.resolve();
  const rulesOf = (orgId: string): PermissionRules => s.rules?.[orgId] ?? { hqAllow: [], savedAllow: [], deny: [] };
  const emptyConnectors: ConnectorsInfo = {
    departments: [], forbidden: [], forbiddenLocal: [], forbiddenProblems: [], forbiddenWarnings: [], available: [], notGrantable: [], local: [],
    session: { started: false, loaded: [], keptOut: [], claudeAiOff: false, claudeAiTurnedOff: [], forbiddenRules: [], mcpLocked: false }, error: null,
  };
  const defaultAbout = (orgId: string): AboutInfo => ({
    appVersion: '0.1.0', claudeVersion: s.prereq.claude.version, claudeRange: s.prereq.claude.range, pluginInstalled: s.prereq.plugin?.installed ?? null,
    pluginLatest: s.prereq.plugin?.latest ?? null, pluginSource: s.prereq.plugin?.source ?? null, pluginBundled: s.prereq.plugin?.bundledVersion ?? null, frameworkVersion: view(orgId)?.frameworkVersion ?? null, hqPath: `/tmp/${orgId}-hq`,
    scheduledSection: s.scheduled?.[orgId] !== undefined,
    // Creating is on wherever the section is.
    scheduledCreate: s.scheduledCreate !== undefined || s.scheduled?.[orgId] !== undefined,
    // A scene with results has their preview on.
    ...(s.results ? { resultPreview: true, resultPages: !!s.pageOpened } : {}),
  });

  const noTrial: TrialState = { fingerprint: '', needed: true, canCreate: false, status: 'failed', failure: 'off' };
  const scheduledOf = (orgId: string) =>
    s.scheduled?.[orgId] ?? { account: null, own: [], others: null, readAt: null, reason: 'off' as const, unreadable: 0, gone: [], otherOrgs: [], otherAccount: false, canAdd: false, recordUnread: false, late: [], canChange: false, unrecorded: { count: 0, busy: false } };

  const api: MockApi = {
    emit: (event) => {
      if (event.type === 'pictures-changed') {
        const key = `${event.threadId}|${event.entryId}`;
        const later = s.picturesLater?.[key];
        if (later && s.pictures) s.pictures[key] = later;
      }
      if (event.type === 'result-changed') swapResults(s.resultsLater, `${event.threadId}|${event.entryId}`);
      for (const l of [...listeners]) l(event);
    },
    listOrgs: () => (s.hang?.listOrgs ? never() : Promise.resolve({ orgs: s.orgs, activeOrgId: s.activeOrgId })),
    getUsage: () => Promise.resolve(s.usage ?? null),
    refreshUsage: () => Promise.resolve(s.usageRefresh ?? ('ok' as const)),
    openOrgDialog: () => Promise.resolve(null),
    activateOrg: (orgId) => (s.hang?.activateOrg ? never() : Promise.resolve(view(orgId))),
    getOrgView: (orgId) => Promise.resolve(view(orgId)),
    getOrgChart: (orgId) => Promise.resolve(s.charts?.[orgId] ?? never<{ chart: OrgChart; live: OrgChartLive }>()),
    getThread: (orgId, threadId) => Promise.resolve(s.threads[`${orgId}|${threadId}`] ?? stub(orgId, threadId)),
    send: done,
    askInbox: done,
    readHeldNote: (_org, id) => Promise.resolve(s.heldNotes?.[id] ?? { kind: 'gone' }),
    askHeldNote: () => Promise.resolve({ ok: true }),
    runCommand: () => Promise.resolve(false),
    cancelCommand: done,
    withdrawQueued: () => Promise.resolve(null),
    continueAfterFull: () => Promise.resolve(null),
    getImage: (_orgId, id) => Promise.resolve(s.images?.[id] ?? null),
    openFile: () => Promise.resolve(true),
    getPictures: (_orgId, threadId, entryId) => Promise.resolve(s.pictures?.[`${threadId}|${entryId}`] ?? []),
    getPicture: (_orgId, _threadId, entryId, n) => Promise.resolve(s.pictureData?.[`${entryId}|${n}`] ?? null),
    saveAnswerPicture: () => Promise.resolve({ status: 'cancelled' as const }),
    revealPicture: () => Promise.resolve(false),
    getResults: (_orgId, threadId, entryId) => Promise.resolve(s.results?.[`${threadId}|${entryId}`] ?? []),
    readResult: (_orgId, threadId, entryId, n) => {
      const content = s.resultContents?.[`${threadId}|${entryId}|${n}`];
      return content ? Promise.resolve(content) : never();
    },
    openResultOutside: () => Promise.resolve(false),
    revealResult: () => Promise.resolve(false),
    watchResult: (_orgId, threadId, entryId) => {
      swapResults(s.resultsOnOpen, `${threadId}|${entryId}`);
      return Promise.resolve(true);
    },
    unwatchResult: () => Promise.resolve(),
    // The isolated page is a native view: a scene draws only what the app draws around it.
    openPage: () => Promise.resolve(s.pageOpened ?? { state: 'ok' as const, id: 1, version: 'v1', blocked: false }),
    updatePage: () => Promise.resolve({ state: 'ok' as const, id: 2, version: 'v1', blocked: false }),
    placePage: () => Promise.resolve(),
    focusPage: () => Promise.resolve(false),
    closePage: () => Promise.resolve(),
    revealSaved: () => Promise.resolve(false),
    getOrgIcon: (orgId) => Promise.resolve(s.orgIcons?.[orgId] ?? null),
    pickOrgIcon: () => Promise.resolve(null),
    saveOrgIcon: () => Promise.resolve({ ok: true }),
    removeOrgIcon: () => Promise.resolve({ ok: true }),
    getLooks: (orgId) => Promise.resolve(s.looksByOrg?.[orgId] ?? null),
    saveLook: () => Promise.resolve({ ok: true as const }),
    resetLook: () => Promise.resolve({ ok: true as const }),
    pickPictureSource: () => Promise.resolve(null),
    savePicture: () => Promise.resolve({ ok: true as const }),
    removePicture: () => Promise.resolve({ ok: true }),
    getLookPicture: () => Promise.resolve(s.lookPictureUrl ?? null),
    listTabs: (orgId) => Promise.resolve(s.tabs[orgId] ?? []),
    closeTab: done,
    startTab: (orgId, agent) => Promise.reject(new Error(`mock: startTab(${orgId}, ${agent}) is not available`)),
    handOver: done,
    respondPermission: done,
    // Only commands can be edited, so the real validator is asked about a Bash rule.
    checkPermissionRule: (_requestId, rule) => Promise.resolve(validateRule(rule, 'Bash', '/work/acme')),
    answerQuestion: () => Promise.resolve(true),
    checkPrereqs: () => Promise.resolve(s.prereq),
    signIn: done,
    retrySignIn: done,
    startSignInInTerminal: done,
    cancelSignIn: done,
    startPrereqFix: done,
    cancelPrereqFix: done,
    getPrereqFixes: () => Promise.resolve(s.prereqFix ?? { claude: { phase: 'idle', canCancel: false }, git: { phase: 'idle', canCancel: false } }),
    openPrereqHelp: done,
    installPlugin: done,
    updateClaude: async () => ({ ok: true as const }),
    getClaudeUpdate: () => Promise.resolve(scene.state.claudeUpdate ?? { state: 'upToDate', current: '0.0.0', latest: '0.0.0', native: true, command: 'claude update', checking: false, error: null }),
    getAppUpdate: () => Promise.resolve({ state: 'idle', current: '0.0.0', latest: null, error: null }),
    updateApp: done,
    updateOrg: done,
    openTerminal: done,
    getHealth: () => Promise.resolve(s.health),
    retryPush: () => Promise.resolve(true),
    signInGithub: done,
    cancelGithubSignIn: done,
    startHistory: () => Promise.resolve({ ok: true as const }),
    newSession: () => Promise.resolve(true),
    cleanUpIgnoredRules: () => Promise.resolve(0),
    stopLeftoverProcess: () => Promise.resolve(true),
    sync: () => Promise.resolve(true),
    setThreadRun: (orgId, threadId) => Promise.resolve(s.threads[`${orgId}|${threadId}`] ?? null),
    getTips: () => Promise.resolve({ off: false, tips: s.tip ? [s.tip] : [], standing: [], done: [], dismissed: [] }),
    dismissTip: done,
    getUiLanguage: () => Promise.resolve({ setting: 'system', resolved: 'en', system: 'en', intl: 'en', available: [{ code: 'en', name: 'English' }] }),
    setUiLanguage: () => Promise.resolve(null),
    getSettings: (orgId) => Promise.resolve(s.settingsByOrg?.[orgId] ?? s.settings),
    setSettings: (orgId) => Promise.resolve(s.settingsByOrg?.[orgId] ?? s.settings),
    applySettings: done,
    resetSettings: () => Promise.resolve(null),
    restartApp: done,
    getPermissionRules: (orgId) => Promise.resolve(rulesOf(orgId)),
    removeSavedRule: (orgId, rule) => {
      const r = rulesOf(orgId);
      return Promise.resolve({ ...r, savedAllow: r.savedAllow.filter((x) => x.rule !== rule) });
    },
    getAbout: (orgId) => Promise.resolve(s.about?.[orgId] ?? defaultAbout(orgId)),
    getScheduled: (orgId) =>
      s.hang?.getScheduled ? never() : Promise.resolve(scheduledOf(orgId)),
    getScheduledStored: (orgId) => Promise.resolve(scheduledOf(orgId)),
    getScheduledTask: (orgId, id) => Promise.resolve(s.scheduledTasks?.[`${orgId}|${id}`] ?? { ok: false as const, reason: 'notFound' as const }),
    getScheduledReports: done,
    recordScheduledResults: () => Promise.resolve(true),
    openScheduledNote: () => Promise.resolve(true),
    readScheduledForAdd: (orgId) => Promise.resolve(s.scheduledAdd?.[orgId] ?? { kind: 'notLink' as const }),
    addScheduledTask: () => Promise.resolve({ ok: true as const }),
    keepScheduledChange: () => Promise.resolve({ ok: true as const }),
    withdrawScheduledApproval: () => Promise.resolve({ ok: true as const, running: false, recordSaved: true }),
    getScheduledReapproval: (orgId, { id }) => Promise.resolve(s.scheduledReapprovals?.[`${orgId}|${id}`] ?? { ok: false as const, reason: 'notFound' as const }),
    reapproveScheduledTask: () => Promise.resolve({ ok: true as const, running: false, recordSaved: true }),
    pauseScheduledTask: () => Promise.resolve(s.scheduledActions?.pause ?? { ok: true as const, running: false, recordSaved: true }),
    resumeScheduledTask: () => Promise.resolve(s.scheduledActions?.resume ?? { ok: true as const, running: false, recordSaved: true }),
    runScheduledTask: () => Promise.resolve(s.scheduledActions?.run ?? { ok: true as const, running: false, recordSaved: true }),
    setScheduledTime: () => Promise.resolve(s.scheduledActions?.time ?? { ok: true as const, running: false, recordSaved: true }),
    // A delete that worked takes the task out of what the app holds.
    deleteScheduledTask: (orgId, { id }) => {
      const answer = s.scheduledActions?.delete ?? { ok: true as const, running: false, recordSaved: true };
      const held = s.scheduled?.[orgId];
      if (answer.ok && held) s.scheduled![orgId] = { ...held, own: held.own.filter((x) => x.id !== id) };
      return Promise.resolve(answer);
    },
    deleteOtherScheduledTask: (orgId, { id }) => {
      const answer = s.scheduledActions?.delete ?? { ok: true as const, running: false, recordSaved: true };
      const held = s.scheduled?.[orgId];
      if (answer.ok && held?.others) s.scheduled![orgId] = { ...held, others: held.others.filter((x) => x.id !== id) };
      return Promise.resolve(answer);
    },
    dismissScheduledTask: () => Promise.resolve(s.scheduledActions?.dismiss ?? { ok: true as const, running: false, recordSaved: true }),
    dismissScheduledProblem: () => Promise.resolve(true),
    planScheduledTask: () => Promise.resolve(s.scheduledCreate?.plan ?? { ok: false as const, error: 'off' as const }),
    createScheduledTask: () => Promise.resolve(s.scheduledCreate?.create ?? { ok: false as const, reason: 'off' as const }),
    planScheduledEdit: () => Promise.resolve(s.scheduledEdit?.plan ?? { ok: false as const, reason: 'off' as const }),
    saveScheduledEdit: () => Promise.resolve(s.scheduledEdit?.save ?? { ok: false as const, reason: 'off' as const }),
    approveScheduledEdit: () => Promise.resolve(s.scheduledEdit?.approve ?? { ok: false as const, reason: 'off' as const }),
    discardScheduledPlan: done,
    getScheduledConnectors: () => Promise.resolve(s.scheduledCreate?.connectors ?? { choices: [], complete: false }),
    getScheduledOrgAccess: (orgId) => Promise.resolve(s.scheduledOrgAccess?.[orgId] ?? { state: 'off' as const, account: null }),
    chooseScheduledOrg: () => Promise.resolve({ ok: false as const, reason: 'off' as const }),
    // A plan never tried, as main answers it: nothing shows above the card.
    getScheduledTrial: () => Promise.resolve(s.scheduledCreate?.trial ?? { fingerprint: '', needed: false, canCreate: true, status: 'none' }),
    tryScheduledPlan: () => Promise.resolve(s.scheduledCreate?.tried ?? noTrial),
    stopScheduledTrial: () => Promise.resolve(noTrial),
    dismissScheduledCreation: () => Promise.resolve(true),
    saveScheduledTask: () => Promise.resolve(true),
    addConnector: () => Promise.resolve({ ok: true, restart: 'done' }),
    removeConnector: () => Promise.resolve({ ok: true, restart: 'done' }),
    signInConnector: () => Promise.resolve(s.connectorResults?.signIn ?? { ok: true, restart: 'done' }),
    connectCatalog: () => Promise.resolve(s.connectorResults?.catalog ?? { ok: true, restart: 'done' }),
    addConnectorToClaudeAi: () => Promise.resolve({ ok: true, confirmUrl: null }),
    refreshConnectors: () => Promise.resolve({ ok: true, restart: 'done' }),
    setClaudeAiConnectorOff: () => Promise.resolve({ ok: true, restart: 'done' }),
    getConnectors: (orgId) => Promise.resolve(s.connectors?.[orgId] ?? emptyConnectors),
    readDecision: () => Promise.resolve(s.decisionRecord ?? null),
    getModels: () => Promise.resolve(s.models ?? { models: SAMPLE_MODELS, loading: false, reason: null }),
    retryModels: () => Promise.resolve(s.models ?? { models: SAMPLE_MODELS, loading: false, reason: null }),
    getChapters: () => Promise.resolve(s.chapters ?? { cards: [], backfillChapters: [], backfill: { status: 'none', mode: 'find', cap: '30d', fromEntryId: null, cursorEntryId: null, chunksDone: 0, chunksTotal: 0, startedAt: null, finishedAt: null, error: null }, dismissed: false, periods: { summaries: {}, problems: [] } }),
    estimateChapterBackfill: () => Promise.resolve({ ok: false, reason: 'updateOrg' }),
    startChapterBackfill: () => Promise.resolve({ ok: false, reason: 'updateOrg' }),
    pauseChapterBackfill: () => Promise.resolve(null),
    dismissChapterBackfill: done,
    resumeChapter: () => Promise.resolve({ ok: true }),
    getStreams: () => (s.streams?.hang ? never() : Promise.resolve(s.streams?.info ?? { state: 'hidden', open: [], everOpened: false, aliases: {}, topicCount: 0, topicStreams: [], readOnly: false, find: EMPTY_STREAM_FIND, dismissed: false })),
    getStream: () => (s.streams?.detail ? Promise.resolve(s.streams.detail) : never()),
    closeStream: () => Promise.resolve({ ok: true }),
    setPendingStreamCloses: done,
    estimateStreamFind: () => Promise.resolve(s.streams?.estimate ?? { ok: false, reason: 'updateOrg' }),
    startStreamFind: () => Promise.resolve({ ok: false, reason: 'updateOrg' }),
    pauseStreamFind: () => Promise.resolve(null),
    createStreams: () => Promise.resolve({ created: [], failed: [], existing: [] }),
    dismissStreamFind: done,
    listSkillSources: () => Promise.resolve(s.skills?.sources ?? []),
    listSkills: (sourceId) => Promise.resolve(s.skills?.bySource[sourceId] ?? { sourceId, skills: [] }),
    getSkill: (sourceId, name) => {
      const known = s.skills?.details?.[`${sourceId}|${name}`];
      const skill = s.skills?.live ? s.skills.bySource[sourceId]?.skills.find((k) => k.name === name) : undefined;
      return Promise.resolve(known ?? (skill ? { skill, bodyTruncated: false, frontmatter: [{ key: 'name', value: skill.name }, { key: 'description', value: skill.description }], body: '' } : null));
    },
    readSkillFile: () => Promise.resolve({ ok: false, reason: 'notFound' }),
    readSkillFileForEdit: (sourceId, name, relPath) => Promise.resolve(s.skills?.editFiles?.[`${sourceId}|${name}|${relPath}`] ?? { ok: false, error: 'notFound' }),
    saveSkillFile: () => Promise.resolve({ ok: true, version: 'mock' }),
    writeNewSkill: (req) => {
      // `skills.live`: the skill lands in the waiting list, as in the app, so the list reads it again.
      const sk = s.skills;
      if (sk?.live) {
        const entry = sk.bySource['personal-pending'] ?? { sourceId: 'personal-pending', skills: [] };
        const view: SkillView = {
          ref: `personal/${req.name}`, sourceId: 'personal-pending', name: req.name, description: composeDescription(req.whatItDoes, req.whenToUse), invocation: 'auto-and-named', allowedTools: [],
          hasScripts: false, hash: 'sha256:' + 'ab'.repeat(32), sizeBytes: 300, tokenEstimate: 60, updatedAt: new Date().toISOString(), problems: [],
          files: [{ path: 'SKILL.md', size: 300, isScript: false, binary: false }], check: { status: 'not-needed', reasons: [], blocks: false, record: null },
        };
        sk.bySource['personal-pending'] = { ...entry, skills: [...entry.skills, view] };
      }
      return Promise.resolve({ ok: true, name: req.name });
    },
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
    applySkillConnections: (plan) => {
      // `skills.live`: the org gets a copy of the skill and the role gets it, as `connectSkill` writes them.
      const sk = s.skills;
      if (!sk?.live) return Promise.resolve([]);
      return Promise.resolve(
        plan.map((p) => {
          const org = sk.orgs?.[p.orgId];
          const connected = p.connect.map((c) => {
            const from = sk.bySource[c.sourceId]?.skills.find((k) => k.name === c.name);
            const result: ConnectResult = { ok: true, ref: `org/${c.name}`, name: c.name, createdCopy: true, reusedCopy: false, assignedPluginSkill: false, alreadyAssigned: false, needsPluginFiles: false, agentFile: 'updated' };
            if (org && from) {
              const origin = { kind: 'personal' as const, provider: 'claude' as const, ref: from.ref, fingerprint: from.hash };
              const fork = { adapted: false, originalChanged: false, skipped: false, originalAvailable: true, needsCheck: false, needsPluginFiles: false };
              const orgSource = `org:${p.orgId}`;
              const list = sk.bySource[orgSource] ?? { sourceId: orgSource, skills: [] };
              sk.bySource[orgSource] = { ...list, skills: [...list.skills, { ...from, ref: `org/${c.name}`, sourceId: orgSource, fork }] };
              org.copies = [...org.copies, { name: c.name, location: 'org', origin, copied: new Date().toISOString().slice(0, 10), fork }];
              org.roles = org.roles.map((r) => (r.roleId === c.roleId ? { ...r, tokenEstimate: r.tokenEstimate + from.tokenEstimate, skills: [...r.skills, { ref: `org/${c.name}`, name: c.name, kind: 'org', description: from.description, missing: false, tokenEstimate: from.tokenEstimate, needsTools: [], problems: [], origin, fork }] } : r));
            }
            return { roleId: c.roleId, sourceId: c.sourceId, name: c.name, result };
          });
          // The app's folder watcher reports the change, and the Skills view reads that org's skills again.
          setTimeout(() => { for (const l of [...listeners]) l({ type: 'skills', orgId: p.orgId }); }, 100);
          return { orgId: p.orgId, ok: true, disconnected: [], connected };
        }),
      );
    },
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
    setupData: () => Promise.resolve(s.setup?.dataError ? { error: s.setup.dataError, code: 'unreadable' as const } : SETUP_DATA_SAMPLE),
    installSetupPlugin: () => Promise.resolve({ ok: true as const }),
    pickNotesFolder: () => Promise.resolve({ path: '/Users/me/Notes', ok: true }),
    pickSetupFolder: () => Promise.resolve(s.setup?.pick ?? { path: '/Users/me/Orgs/acme-hq', ok: true, entries: [] }),
    startSetup: () => Promise.resolve({ runId: 'r1' }),
    sendSetup: done,
    stopSetup: done,
    retrySetup: () => Promise.resolve({ error: '', movedTo: [] }),
    installSetupOrgPlugin: () => Promise.resolve({ ok: true as const }),
    finishSetup: () => Promise.resolve(null),
    getSetupThread: (runId) => Promise.resolve(s.threads[`setup|setup:${runId}`] ?? stub('setup', `setup:${runId}`)),
    getSetupState: (runId) => Promise.resolve({ runId, busy: false, exited: false, hqReady: false, facts: EMPTY_FACTS, answersFile: '/tmp/coa-setup-x/answers.yaml', error: null }),
    setWaitingFocusAvailable: done,
    setHeldNotesAvailable: done,
    setReplySelectionAvailable: done,
    setNeedsInputCount: done,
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
