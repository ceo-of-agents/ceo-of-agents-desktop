export interface PluginPin {
  version: string;
  tag: string;
  commit: string;
  repo: string;
}
export const PLUGIN_BUILD_DIR: string;
export function manifestVersion(dir: string): string | null;
export function readPin(file: string): PluginPin;
export function verifyPlugin(pin: PluginPin, dir: string, commit: string): string[];
export function isFetched(pin: PluginPin, dir: string): boolean;
export function fetchPlugin(pin: PluginPin, target: string): string;
export function ensurePlugin(rootDir?: string): string;
