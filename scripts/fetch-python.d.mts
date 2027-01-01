export interface PythonPinEntry {
  url: string;
  sha256: string;
  size: number;
}
export interface PythonPin {
  version: string;
  x64: PythonPinEntry;
  arm64: PythonPinEntry;
}
export interface DownloadOptions {
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
}
export const PYTHON_BUILD_DIR: string;
export const PYTHON3_DIR: string;
export const PYTHON_DIR: string;
export const ARCHES: string[];
export function versionTag(version: string): string;
export function readPin(file: string): PythonPin;
export function verifyDownload(entry: PythonPinEntry, data: Uint8Array): string[];
export function unsafeEntry(zip: Uint8Array): string | null;
export function unpackLayout(zip: Uint8Array, version: string, target: string): void;
export function download(entry: PythonPinEntry, options?: DownloadOptions): Promise<Uint8Array>;
export function ensurePython(arch: string, rootDir?: string, options?: DownloadOptions): Promise<string>;
