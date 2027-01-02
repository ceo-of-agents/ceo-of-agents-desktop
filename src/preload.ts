import { contextBridge, ipcRenderer } from 'electron';
import type { AppEvent, CoaApi } from './shared/types';

// Each API method maps to one ipcMain.handle channel of the same name (see src/main/ipc.ts).
const methods = [
  'listOrgs', 'openOrgDialog', 'activateOrg', 'getOrgView', 'getOrgChart', 'getThread', 'send', 'askInbox', 'readHeldNote', 'askHeldNote', 'continueAfterFull', 'runCommand', 'cancelCommand', 'withdrawQueued', 'getImage', 'getPictures', 'getPicture', 'saveAnswerPicture', 'revealPicture', 'revealSaved', 'getResults', 'readResult', 'openResultOutside', 'revealResult', 'watchResult', 'unwatchResult', 'openPage', 'updatePage', 'placePage', 'focusPage', 'closePage', 'openFile', 'getOrgIcon', 'pickOrgIcon', 'saveOrgIcon', 'removeOrgIcon', 'getLooks', 'saveLook', 'resetLook', 'pickPictureSource', 'savePicture', 'removePicture', 'getLookPicture', 'listTabs', 'startTab', 'handOver',
  'closeTab',
  'respondPermission', 'checkPermissionRule', 'answerQuestion', 'checkPrereqs', 'signIn', 'retrySignIn', 'startSignInInTerminal', 'cancelSignIn', 'startPrereqFix', 'cancelPrereqFix', 'getPrereqFixes', 'openPrereqHelp', 'installPlugin', 'updateClaude', 'getClaudeUpdate', 'getAppUpdate', 'updateApp', 'updateOrg', 'openTerminal',
  'applySettings',
  'getHealth', 'sync', 'getUiLanguage', 'setUiLanguage', 'getSettings', 'setSettings', 'resetSettings', 'restartApp', 'getTips', 'dismissTip', 'setThreadRun', 'getModels', 'retryModels', 'openExternal',
  'retryPush', 'signInGithub', 'cancelGithubSignIn', 'startHistory', 'newSession', 'cleanUpIgnoredRules', 'stopLeftoverProcess', 'getPermissionRules', 'removeSavedRule', 'getAbout', 'getScheduled', 'getScheduledStored', 'getScheduledTask', 'getScheduledReports', 'recordScheduledResults', 'openScheduledNote', 'readScheduledForAdd', 'addScheduledTask', 'keepScheduledChange', 'pauseScheduledTask', 'saveScheduledTask', 'runScheduledTask', 'resumeScheduledTask', 'withdrawScheduledApproval', 'getScheduledReapproval', 'reapproveScheduledTask', 'setScheduledTime', 'deleteScheduledTask', 'deleteOtherScheduledTask', 'dismissScheduledTask', 'dismissScheduledProblem', 'planScheduledTask', 'createScheduledTask', 'planScheduledEdit', 'saveScheduledEdit', 'approveScheduledEdit', 'discardScheduledPlan', 'dismissScheduledCreation', 'getScheduledConnectors', 'getScheduledOrgAccess', 'chooseScheduledOrg', 'getScheduledTrial', 'tryScheduledPlan', 'stopScheduledTrial', 'getDispatches', 'ackDispatches', 'getConnectors', 'addConnector', 'removeConnector', 'signInConnector', 'connectCatalog', 'addConnectorToClaudeAi', 'refreshConnectors', 'setClaudeAiConnectorOff', 'readDecision',
  'getChapters', 'estimateChapterBackfill', 'startChapterBackfill', 'pauseChapterBackfill', 'dismissChapterBackfill', 'resumeChapter',
  'getStreams', 'getStream', 'closeStream', 'setPendingStreamCloses', 'estimateStreamFind', 'startStreamFind', 'pauseStreamFind', 'createStreams', 'dismissStreamFind',
  'setupData', 'installSetupPlugin', 'pickSetupFolder', 'startSetup', 'sendSetup', 'retrySetup', 'installSetupOrgPlugin', 'stopSetup', 'finishSetup', 'getSetupThread', 'getSetupState',
  'pickNotesFolder',
  'getUsage', 'refreshUsage', 'setWaitingFocusAvailable', 'setHeldNotesAvailable', 'setReplySelectionAvailable', 'setNeedsInputCount',
  'listSkillSources', 'listSkills', 'getSkill', 'readSkillFile', 'readSkillFileForEdit', 'saveSkillFile', 'writeNewSkill', 'getSkillsAccount', 'getOrgSkills', 'connectSkill', 'disconnectSkill', 'addDraftToOrg', 'deleteDraftFromOrg', 'revealSkill', 'getRequiredPlugins', 'setPluginEnabled', 'deletePendingSkill', 'setRoleSkillMode', 'applySkillConnections', 'fixSkillDrift',
  'runSkillCheck', 'allowSkillAnyway', 'importSkillsFromFolder', 'importSkillsFromLink', 'commitSkillImport', 'cancelSkillImport', 'getDiscover', 'addDiscoveredSkill',
] as const;

const api: Record<string, unknown> = {};
for (const m of methods) api[m] = (...args: unknown[]) => ipcRenderer.invoke(m, ...args);
api.onEvent = (listener: (event: AppEvent) => void) => {
  const fn = (_e: unknown, event: AppEvent) => listener(event);
  ipcRenderer.on('event', fn);
  return () => ipcRenderer.removeListener('event', fn);
};

contextBridge.exposeInMainWorld('coa', api as unknown as CoaApi);
