/** What to call the place where a person types commands, ready to follow "in" or "Open": "a command window" on Windows (never "Terminal"), "Terminal" elsewhere. */
export function terminalName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'a command window' : 'Terminal';
}
