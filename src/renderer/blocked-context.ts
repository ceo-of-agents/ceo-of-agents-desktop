// What the app knows about why a person cannot go on (requirements, sign-in, installs), for the notices that offer the fix
// where they are: above the composer and in the views that need a sign-in.
import { createContext } from 'react';
import type { PluginActionState, PrereqFixStates, PrereqStatus, SignInState } from '../shared/types';
import type { useClaudeUpdateRun } from './claude-update-run';

export interface Blocked {
  orgId: string | null;
  prereq: PrereqStatus | null;
  signIn: SignInState;
  pluginAction: PluginActionState | null;
  fixes: PrereqFixStates;
  updateRunning: boolean;
  update: ReturnType<typeof useClaudeUpdateRun>;
  /** The top banner draws the progress and help of the sign-in or of the install of Claude Code. */
  banner: boolean;
}

export const BlockedContext = createContext<Blocked | null>(null);
