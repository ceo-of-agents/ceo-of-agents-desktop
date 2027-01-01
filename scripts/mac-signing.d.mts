export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}
export interface RunOptions {
  input?: string;
  stdio?: 'inherit' | 'ignore' | Array<'ignore' | 'pipe' | 'inherit'>;
}
export type Runner = (cmd: string, args: string[], options?: RunOptions) => RunResult;
export interface Identity {
  hash: string;
  name: string;
}
export interface Code {
  files: string[];
  bundles: string[];
}
export type EntitlementsKind = 'app' | 'helper';
export interface SignStep {
  path: string;
  entitlements: EntitlementsKind | null;
}
export interface CodesignInfo {
  authorities: string[];
  teamId: string | null;
  runtime: boolean;
  adhoc: boolean;
  timestamp: string | null;
}
export const IDENTITY_ENV: string;
export const PROFILE_ENV: string;
export const DEFAULT_PROFILE: string;
export const ENTITLEMENTS: Record<EntitlementsKind, string>;
export function run(cmd: string, args: string[], options?: RunOptions): RunResult;
export function parseArgs(argv: string[]): { test: boolean; release: boolean };
export function parseIdentities(output: string): Identity[];
export function chooseIdentity(identities: Identity[], wanted?: string): Identity;
export function preflight(options: { release: boolean; env?: Record<string, string | undefined>; runner?: Runner }): { identity: string; profile: string } | null;
export function isMachO(head: Buffer): boolean;
export function findCode(appDir: string): Code;
export function signingPlan(code: Code, executableOf: (bundle: string) => string): SignStep[];
export function entitled(bundles: string[]): SignStep[];
export function executableReader(appDir: string, runner?: Runner): (bundle: string) => string;
export function signArgs(options: { path: string; identity: string; entitlements?: string | null; timestamp?: boolean }): string[];
export function signApp(
  appDir: string,
  options: { identity: string; entitlements?: Record<EntitlementsKind, string>; timestamp?: boolean; runner?: Runner },
): void;
export function parseNotaryResult(stdout: string): { accepted: boolean; id: string | null; status: string | null };
export function notarize(file: string, profile: string, runner?: Runner): string | null;
export function parseCodesign(output: string): CodesignInfo;
export function signatureProblems(info: CodesignInfo, options: { teamId: string | null; runtime?: boolean }): string[];
export function sameEntitlements(actual: object | null, expected: object): boolean;
