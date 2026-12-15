import type { GitStatus } from '../shared/types';

/** The Terminal command that fixes a git problem the person can fix themselves (macOS), or null when there is none to give. */
export function gitFixCommand(git: GitStatus): string | null {
  if (git.found && !git.devToolsMissing) return null;
  if (git.cause === 'license') return 'sudo xcodebuild -license accept';
  if (git.cause === 'devTools' || git.devToolsMissing) return 'xcode-select --install';
  return null;
}
