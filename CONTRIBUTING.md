# Contributing

1. Read `CLAUDE.md` (stack, layout, hard rules).
2. Branch from `main`; keep changes small.
3. Run `npm run check` (eslint, type check, unit tests). Everything must be green.
4. Live checks against Claude Code: only on a copy of an hq in a temp folder with the git remote removed, with `COA_USER_DATA` set to a temp folder and `COA_MODEL=haiku`. Plugin install, update and sign-in only with an empty `CLAUDE_CONFIG_DIR`.
5. Before committing fixtures, scrub personal data (paths, names, ids) and grep for it.
6. Commit messages: `<type>: short message`. Open a PR to `main` that says what and why, with a short demo script.

## Add a string
1. Add the key and its English text to `src/shared/strings/en.json` (`area.name`; a plural is `<key>.one` and `<key>.many`; `{name}` marks a value filled in at run time). A text that names a button takes the label as such a value, never written by hand.
2. Use it as `t('area.name', { name })` or `tn('area.name', count)`. Never write interface text inline in JSX or in a dialog.
3. Dates, times and numbers go through `src/shared/format.ts`. Text written by agents or read from an org's files is shown as it is, never through `t()`.
4. Run `npm run check`: it fails on inline text and on a key that is missing.

## Add a language
1. Copy `src/shared/strings/en.json` to `src/shared/strings/<code>.json`, with a BCP 47 code (`it`, `pt-BR`).
2. Translate the values. Keep every key and every `{placeholder}`; set `language.name` to the language's own name ("Italiano"). A language with more plural forms than one and many adds keys such as `<key>.few`, only for a key that has `<key>.many` in English.
3. Run `npm run check`. No code change is needed: the app finds the file and lists it in Settings > General > Language.
