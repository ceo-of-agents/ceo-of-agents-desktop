import type { Plugin } from 'vite';
export function localesModuleSource(dir?: string): string;
export function localesEsbuildPlugin(dir?: string): { name: string; setup(build: unknown): void };
export function localesVitePlugin(dir?: string): Plugin;
