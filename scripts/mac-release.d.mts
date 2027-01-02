import type { Runner } from './mac-signing.mjs';

export const DRY_RUN_ENTITLEMENT: string;
export function dryRunPlist(xml: string): string;
export function verifyRules(dryRun: boolean): {
  apple: boolean;
  authority: (name: string | undefined) => boolean;
  entitlements: <T extends object | null>(expected: T) => T;
};
export function teamProblem(teamId: string | null, options?: { expected?: string | null; required?: boolean }): string | null;
export function makeImage(options: { appDir: string; image: string; runner?: Runner }): void;
export function releaseApp(options: {
  appDir: string;
  dmg: string;
  identity: string;
  profile?: string;
  keychain?: string;
  test?: boolean;
  dryRun?: boolean;
  runner?: Runner;
}): void;
