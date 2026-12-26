// A permission request as the main process builds it: summary, proposed rule and details come from the app's own functions,
// so a card in a shot says what the app would say. All data is made up.
import { permissionDetails, summarize } from '../../src/main/claude/permissions';
import { ruleFor } from '../../src/main/claude/rules';
import type { AppEvent, ThreadId } from '../../src/shared/types';

export const SHOTS_HQ = '/work/acme';

export function permissionEvent(requestId: string, toolName: string, input: unknown, orgId = 'acme', threadId: ThreadId = 'cos'): AppEvent {
  return {
    type: 'permission',
    request: {
      requestId, orgId, threadId, toolName, input,
      summary: summarize(toolName, input, SHOTS_HQ),
      rule: ruleFor(toolName, input, SHOTS_HQ),
      details: permissionDetails(toolName, input, SHOTS_HQ),
    },
  };
}
