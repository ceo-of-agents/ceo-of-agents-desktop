/** True when the app runs on Windows (the renderer is sandboxed: it reads the browser's own platform). */
export function isWindows(nav: Pick<Navigator, 'platform' | 'userAgent'> = navigator): boolean {
  return nav.platform.startsWith('Win') || nav.userAgent.includes('Windows');
}
