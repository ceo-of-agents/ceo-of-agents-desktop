// What the org's files say about giving a role a connector. Reads only; never throws.
import { COS_ROLE } from '../../shared/skills';
import { readClaudeAiTurnedOff } from '../claude/local-settings';
import { agentToolsLine } from '../hq/connectors';
import { forbiddenDenyRules, readForbiddenPatterns, toolPrefix } from '../hq/forbidden-connectors';
import { grantOf, type ConnectorFacts, type LoadedState } from './connectors';

export function connectorFactsOf(hq: string, departments: readonly { id: string; agent: string }[], owner: string, loaded: readonly LoadedState[]): ConnectorFacts {
  const patterns = readForbiddenPatterns(hq);
  const deny = forbiddenDenyRules(patterns);
  const agent = departments.find((d) => d.id === owner)?.agent;
  return {
    loaded,
    // A list not read whole forbids all: what it left out is not known.
    // One turned off for this org counts as forbidden. A settings file that cannot be read turns none off.
    forbidden: patterns.problems.length || deny.problems.length ? null : [...deny.rules, ...readClaudeAiTurnedOff(hq).map(toolPrefix)],
    granted: owner === COS_ROLE ? 'all' : agent ? grantOf(agentToolsLine(hq, agent)) : [],
  };
}
