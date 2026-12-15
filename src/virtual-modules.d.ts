// Made at build time by scripts/locales-plugin.mjs: every src/shared/strings/<code>.json except en.json.
declare module 'virtual:ui-locales' {
  const locales: Record<string, Record<string, string>>;
  export default locales;
}
