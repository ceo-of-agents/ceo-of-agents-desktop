#!/usr/bin/env node
// A fake `claude -p` for the chapter backfill (no model call). Each call appends what it was given (arguments, folder, prompt, environment switches) as
// one JSON line to FAKE_CLAUDE_LOG, then answers by FAKE_CLAUDE_MODE:
//   split (default) | fenced | malformed | badIds | notSignedIn | slow | crash
// FAKE_FAIL_AT=<n>: the n-th call (1-based, counted in the log) crashes, whatever the mode.
// "split": the first chapter of a chunk continues the previous chapter when the prompt names one (same slug), else starts at the first entry;
// a second chapter, slug FAKE_SLUG (default "topic"), starts at the middle entry of the chunk, state FAKE_STATE (default "closed").
// Every chapter carries a second-person `line` (FAKE_LINE overrides it); the second one resumes FAKE_RESUMED when set. The old fields (state, theme, summary, ...)
// are still sent, to show they are ignored. A prompt of the `lines` pass (it has `=== CHAPTER <slug>: <title> ===` headings) is answered with one line per chapter
// ("You are at <slug>."), except the slugs in FAKE_NO_LINE (comma separated), which are left out.
// The answer has the shape of `--output-format json`: one object with `type: "result"`, `is_error` and `result` (text).
import fs from 'node:fs';

let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => (prompt += c));
process.stdin.on('end', async () => {
  const log = process.env.FAKE_CLAUDE_LOG;
  let calls = 1;
  if (log) {
    try {
      calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).length + 1;
    } catch {
      calls = 1;
    }
    fs.appendFileSync(log, `${JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), prompt, env: { mds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, memory: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY } })}\n`);
  }
  const reply = (result, isError = false) => process.stdout.write(`${JSON.stringify({ type: 'result', subtype: isError ? 'error' : 'success', is_error: isError, result })}\n`);
  if (process.env.FAKE_FAIL_AT && Number(process.env.FAKE_FAIL_AT) === calls) {
    process.stderr.write('boom\n');
    process.exit(3);
  }
  const mode = process.env.FAKE_CLAUDE_MODE || 'split';
  const body = prompt.split('=== TRANSCRIPT ===')[1]?.split('=== END OF TRANSCRIPT ===')[0] ?? '';
  const ids = [...body.matchAll(/^--- (\S+) \| .* \| .* ---$/gm)].map((m) => m[1]);
  const prev = /slug "([^"]+)", title "([^"]+)"/.exec(prompt);
  if (mode === 'split' && /^=== CHAPTER /m.test(prompt)) {
    const skip = (process.env.FAKE_NO_LINE || '').split(',').filter(Boolean);
    const slugs = [...prompt.matchAll(/^=== CHAPTER (\S+): .* ===$/gm)].map((m) => m[1]).filter((x) => !skip.includes(x));
    reply(JSON.stringify({ lines: slugs.map((slug) => ({ slug, line: process.env.FAKE_LINE || `You are at ${slug}.` })) }));
    return;
  }
  const chapters = [];
  if (ids.length > 0) {
    if (prev) chapters.push({ startEntryId: ids[0], title: prev[2], slug: prev[1], line: process.env.FAKE_LINE || 'You keep going.', theme: 'Work', state: 'closed', summary: 'Continues.', whereItStands: 'Going on.', stillOpen: [] });
    else chapters.push({ startEntryId: ids[0], title: 'First topic', slug: 'first-topic', line: process.env.FAKE_LINE || 'You have started.', theme: 'Work', state: 'closed', summary: 'It starts.', whereItStands: 'Done.', stillOpen: ['A loose end'] });
    if (ids.length >= 2) {
      chapters.push({ startEntryId: ids[Math.floor(ids.length / 2)], title: 'Topic', slug: process.env.FAKE_SLUG || 'topic', line: process.env.FAKE_LINE || 'You parked it.', ...(process.env.FAKE_RESUMED ? { resumedFrom: process.env.FAKE_RESUMED } : {}), theme: 'Work', state: process.env.FAKE_STATE || 'closed', summary: 'Another topic.', whereItStands: 'Parked.', stillOpen: [] });
    }
  }
  if (mode === 'split') reply(JSON.stringify({ chapters }));
  else if (mode === 'fenced') reply(`Here you go:\n\`\`\`json\n${JSON.stringify({ chapters })}\n\`\`\``);
  else if (mode === 'malformed') reply('I could not find chapters.');
  else if (mode === 'badIds') reply(JSON.stringify({ chapters: [{ startEntryId: 'not-in-chunk', title: 'X', slug: 'x', theme: '', state: 'closed', summary: '', whereItStands: '', stillOpen: [] }] }));
  else if (mode === 'notSignedIn') reply('Not logged in. Please run /login', true);
  else if (mode === 'slow') await new Promise((r) => setTimeout(r, 20000));
  else if (mode === 'crash') {
    process.stderr.write('boom\n');
    process.exit(3);
  }
});
