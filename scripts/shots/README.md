# Screenshot harness

Renders the real renderer UI (`dist/renderer`, built from `src/renderer`) with a mocked `window.coa` into PNGs, one per scene, 1280 x 820 at scale factor 1 (a scene may set its own `width` and `height` in `scenes.ts`; `SHOTS_SCALE=2` renders at 2x; a scene may also set `now`, a fixed local time for the page clock, and `storage`, localStorage entries set before the app starts). For design review and before/after checks of a restyle. It runs no Claude Code, no git, no network and touches no real data.

## No visible window

- `main.cjs` loads `scripts/live/quiet.cjs` first thing: the app is never activated and no window comes forward.
- `shoot.mjs` starts a copy of Electron with `LSUIElement` set on macOS (`quietElectron`): no Dock icon, not even while it starts.
- Every window is `new BrowserWindow({ show: false, webPreferences: { offscreen: true, ... } })`: it is rendered to a buffer and captured with `capturePage()`; it is never shown, never takes focus. The window is destroyed after each scene.
- `userData` is a throwaway temp folder, so nothing of the real app (settings, localStorage) is read or written.
- No error dialog either: `guard.cjs` (first thing in `main.cjs`) ignores a closed output (`EPIPE`), turns an uncaught error into a `FAIL` line and exit code 1, and ends Electron when `shoot.mjs` is gone. A new script with an Electron main process calls it first.
- Do not replace this with Playwright's Electron driver (`scripts/live/`): it shows a window (invisible there) and runs the built app, not the mocked one.

## Run

```
SHOTS=/some/folder node scripts/shots/shoot.mjs [--no-build] [scene ...]     # or: SHOTS=... npm run shots -- [scene ...]
REDUCED=1 SHOTS=/other/folder node scripts/shots/shoot.mjs                   # prefers-reduced-motion: reduce (files end in -reduced.png)
SHOTS_WIDTH=960 SHOTS=/other/folder node scripts/shots/shoot.mjs               # window width in CSS px (default 1280); files end in -960.png
```

- `SHOTS` (required): output folder.
- No scene names: all scenes. `--no-build`: skip `scripts/build.mjs` (use it when `dist/` is current).
- Exit code is non-zero when a scene fails (selector not found within 6 s, wrong size) or its PNG is blank (one colour).
- If a capture is blank on your machine, GPU is already disabled (`--disable-gpu`); set `SHOTS_DISABLE_GPU=0` to turn that off.

## How it works

- `scenes.ts`: scene data (placeholder names: orgs ACME, BOLT, KITE, chief of staff Ada, departments Max and Lena; the `org-chart-sample` and `org-chart-look-broken` scenes use the invented names from the `sample-org` fixture) and the DOM steps of each scene. All selectors are in the `sel` object at the top: when the UI is restyled, update them there. The UI is driven only through the `CoaApi` contract, events (`AppEvent`) and a few clicks (`click`, `waitFor`, `scroll`, `wait`, `focus`, `press`, `hover`, `select`, `type` steps). `emit` sends one more `AppEvent` at that point of the steps (through the mock's `emit`; a scene's `events` all go out 500 ms after boot, before any step). `select` sets a `<select>` value and sends a bubbling `change` (React handles it like a user pick); `type` sets an `<input>` or `<textarea>` value and sends a bubbling `input` event. `focus` presses Tab with real key events (the page is told it has focus, as the offscreen window never does, and never calls `webContents.focus()`, which can activate the app); `press` sends one more real key (an Electron key code such as `Down`) after a `focus`; `hover` moves the real mouse. `files` pastes or drops files on an element with a real `ClipboardEvent` or `DragEvent` (a `DataTransfer` of `File` objects built in the page).
- localStorage is cleared before each scene, so a remembered panel state never leaks into the next one.
- `mock-api.ts`: a full `CoaApi` backed by a scene, typed against `src/shared/types.ts` (a contract change is a type error under `npm run typecheck`). Writes are no-ops that resolve. A scene's `events` are emitted 500 ms after the renderer subscribes with `onEvent`.
- `preload.ts`: exposes the mock as `window.coa` with `contextBridge`, like `src/preload.ts`. The scene comes from `--shots-scene=<name>`.
- `shoot.mjs` builds the app, bundles `preload.ts` and `scenes.ts` into `dist/shots/` and starts Electron with `main.cjs`.

## Media set (`docs/media/`)

The screenshots, GIFs and MP4 clips of the README come from the `media-*` scenes (1440 x 900 CSS px, sample org only). Run from the repo root, with `T` a scratch folder outside the repo; needs `ffmpeg` with libx264:

```
T=$(mktemp -d)
SHOTS=$T/png SHOTS_SCALE=2 node scripts/shots/shoot.mjs media-hero media-focus-view media-permission media-org-chart media-department-chat media-create-org media-approve media-dispatch
SHOTS=$T/frames SHOTS_SCALE=1 SHOTS_FRAMES=1 node scripts/shots/shoot.mjs --no-build media-approve media-dispatch
node scripts/shots/encode.mjs $T/png $T/frames docs/media [--posters <folder>]
```

- `media-hero` -> `hero.png`, `media-focus-view` -> `focus-view.png`, `media-permission` -> `permission.png`, `media-org-chart` -> `org-chart.png`, `media-department-chat` -> `department-chat.png`, `media-create-org` -> `create-org.png`.
- `media-approve`, `media-dispatch` and the landing page scenes (below) have a `record` setting and a `timeline` (steps at fixed times, mock events through `emit`; `'@now'` and `'@now-<ms>'` in an event become the time the step runs). They record at 30 fps (frames are captured as fast as the offscreen window allows, about 30 to 55 a second, and each 1/30 s tick takes the latest one captured at or before it). They give `<name>.gif` (15 fps), `<name>.mp4` (30 fps) and `<name>-still.png` (last state at 2x). An offscreen window draws no mouse pointer, so recorded scenes draw one that follows `hover` and `click` steps.
- Landing page scenes, short clips for a web page (30 fps, 1440 x 900, dark theme, no toasts): `media-dispatch` (7 s, `dispatch.mp4`), `media-approve` (7.5 s, `approve.mp4`), `media-scene-org-chart` (6 s loop, `scene-org-chart.mp4`: statuses change through `tabs` and `thread-state` events and end where they began), `media-scene-department-chat` (6.5 s, `scene-department-chat.mp4`: the final reply arrives, the pointer presses Hand over, the chat shows the handing-over state), `media-scene-orgs` (6 s, `scene-orgs.mp4`: the pointer picks BOLT, KITE, then ACME again; each org has its own thread and list). To record only these, pass their names to both `shoot.mjs` commands above (the first one at `SHOTS_SCALE=2` gives the stills `encode.mjs` needs). The web page's own encode (smaller MP4s, WebP posters) is a separate step on the `encode.mjs` output, for example `ffmpeg -i <name>.mp4 -an -vf "scale=1442:902,fps=30" -c:v libx264 -preset slow -crf 26 -profile:v high -pix_fmt yuv420p -movflags +faststart out.mp4`.
- `media-skills-add` is for a social post, not the web page: a `record.hideToasts` setting hides the toasts, and `skills.live` makes the mock keep what the Skills view writes. Record it at `SHOTS_SCALE=1` (a 2x capture runs at about 12 distinct frames a second and the mouse hover no longer reaches the page while recording); encode it with its own `ffmpeg` command, not `encode.mjs`.
- `encode.mjs` adds a 1 px `#334155` border, optimises the PNGs (lossless) and encodes the GIFs (15 fps, loop forever) and MP4s (H.264, yuv420p, no audio).
- Scale 2 uses the DevTools device metrics override and `Page.captureScreenshot`: an offscreen window ignores Chromium's scale switch.
- Check every output by eye before committing: only the sample org's names, no real paths or accounts.

## Scenes

| Scene | Shows |
|---|---|
| `permission-*` | The permission card (`permission-scenes.ts`): `parts`, `step2`, `edit-invalid`, `edit-exact`, `connector`, `long`, `long-path`, `search`, `file`, `site`, `background`, `artifact`, `task`, `hostile`, `hostile-name`; narrow: `step2-960` (960 x 600), `step2-floor`, `edit-floor`, `longer-960`, `longer-floor` (the card's texts made 30% longer); two cards: `two`, `two-bottom`. Summary, rule and details of each request come from the app's own functions (`permission-request.ts`); each scene writes `<scene>-card.json` (overflow, buttons in view, filled buttons, widths). The setup run: `create-permission`, `create-permission-write` |
| `media-scheduled-chat`, `-chat-before`, `-list` | Stills of the Scheduled announcement clip, 960 x 880: one org at work, the chat with and without the clock in the top bar, and the list of four recurring tasks; the chief of staff has a picture (`scheduled-gif/ada-avatar.png`). Run them with `SHOTS_SCALE=6` (the limit is 6); their `snap` steps use `clip` (a region in CSS px, with its own `scale` on top of the device scale) for sharp top-right crops. `scheduled-gif/render.mjs` turns them into the GIF and MP4 (see its header) |
| `running-work-helpers`, `-narrow`, `-view`, `-chart` | A department task with two helpers of its own, one flagged as possibly stuck: side panel (also at 960 px), full view, org chart tooltip |
| `process-panel`, `process-states` (each also `-256`, `-300`, `-420`, the panel's width), `process-tooltip`, `process-sheet`, `-sheet-helper`, `process-chart`, `-tip`, `-tip-cos`, `-tip-helpers` | The lines of running work: four runs with two helpers each and the chief of staff's own, every state, the sheet, the chart with the helpers of each kind, its legend and tooltips |
| `rail-many-orgs` | 16 orgs in the rail: the list scrolls under the "My orgs" header, the app identity corner stays pinned above Settings |
| `rail-many-orgs-dense`, `rail-many-orgs-dense-end` | 24 orgs in a 640 px window, some with waiting badges, one busy: the list scrolls on its own and fades out above the divider (no scrollbar); `-end` is scrolled to the last tile, fully opaque, the "+" above the divider |
| `rail-org-icon` | Org with its own icon (`company/icon.png`) in the rail, replacing the initials; the other orgs keep theirs |
| `settings-org-icon` | Settings > General with an org icon: the preview row (Choose image, Remove) and the icon in the org switcher tile |
| `org-switch-sync` | Org switch ACME to BOLT sampled per frame (`-sync.json`: header name, rail active index, waiting cards, department names): a frame that names two orgs is a mixed frame; there must be none |
| `thread-live` | CoS thread: Markdown reply, finished turn with a 5-step summary, running turn (Reading state.md, 3 steps) |
| `thread-table` | Two Markdown tables in a reply: short Code and Priority columns beside one long Description column (whole words in the short columns), and a wide 11-column table that scrolls sideways |
| `thread-code-wrap`, `thread-code-wrap-narrow` | CoS reply with fenced code blocks: a long prose draft, an indented snippet with a long line, a URL with no spaces; all wrap inside the bubble, no sideways scroll, text clear of the copy button. The narrow variant is 960 px wide (the app's minimum) |
| `dept-code-wrap`, `dept-code-wrap-narrow` | The same reply in Max's department chat, at 1280 and 960 px |
| `thread-done-expanded` | Same thread idle, the last activity summary expanded |
| `thread-permission` | Running turn waiting on a permission card (`git push origin feat/x`, rule proposal) |
| `thread-permission-artifact` | The same, for an Artifact publish: the plain sentence (`Publish the artifact "Weekly report"`), no rule input and no Always allow button |
| `thread-permission-scheduled` | The same, for a new scheduled task: plain rows, the warning about all connectors, the instructions behind a button, no Always allow |
| `thread-question` | Running turn waiting on a question card (one single choice with a recommended option, one multi-select) |
| `thread-streaming` | Assistant text streaming in |
| `thread-jump-latest` | Long CoS thread scrolled to the top while a reply arrives (an `emit` step): the "Jump to latest" button with its teal new-content dot |
| `thread-error` | Error plate and the "Claude Code stopped unexpectedly" plate with Start again |
| `thread-failed` | A failed turn: step list unfolded with a failed step, error plate with Try again |
| `thread-empty` | Empty CoS thread: mark, title and three suggestions |
| `thread-reply` | Reply picked on a waiting item: the chip inside the composer |
| `composer-mode` | Footer with the model and effort picker and Mode: Accept edits |
| `composer-mode-menu` | The mode menu open above the footer: four modes with their help texts, a check on the current one |
| `composer-auto-confirm` | Auto mode chosen in the footer's mode menu: the inline confirm (Cancel focused), the button still on the old mode |
| `settings-auto-confirm` | The same confirm in the Settings view (Permissions section) after picking the Auto mode radio |
| `composer-mode-pending` | Mode changed to Plan mode while the chat runs: the "Applies from your next message" note |
| `composer-images` | Two thumbnails (coloured rectangles, PNGs built in `scenes.ts`) pasted into the composer with their remove buttons, then an empty file dropped on the box: the inline error line under the field |
| `thread-image` | A user message with an image above its text in the CoS thread, and one whose image is not in the store ("Image not available") |
| `composer-images-three` | Three 96 px thumbnails in the composer box, each with its remove button |
| `composer-lightbox` | The second of three composer images open in the lightbox: previous/next buttons and the "2 of 3" counter |
| `thread-images-grid` | A user message with four images as 96 px tiles in one row |
| `thread-handoff` | Handoff card followed by the CoS reply |
| `panel-waiting` | "Waiting on you": one item of each kind (ok high, do, decide with options a/b/c, decide without, untagged, unparsed) |
| `panel-waiting-groups` | "Waiting on you" with parent and child items: a high parent collapsed with "3 items below", a `{wait}` group heading (GROUP chip, no buttons) with "1 item below", a plain item; the header counts the asks, children included, the heading left out |
| `panel-waiting-groups-open` | The same, the first parent expanded: its three children nested under a rail, each with its own kind chip and buttons |
| `waiting-group-detail`, `-due` | A click on a `{wait}` group card: the group's detail, with the title, when it is due, a text (`-due`: none) and the items under it as rows |
| `panel-waiting-stream-tags` | A parent with its children opened in an org with streams: each card has the colored label of its own stream, under the stream filter chips with no filter on |
| `panel-waiting-streams`, `-256` | Nine items in seven streams and one with none, at side widths 300 and 256: two chips on (the second picked from "+N" when the row has no place for it), the line that says what they hide |
| `panel-waiting-streams-more` | The same list with one chip on and the "+N" popover open |
| `panel-waiting-streams-long-names` | Long Italian stream names at side width 256, one chip on |
| `waiting-focus-stream` | The focus view on a filtered list ("1 of 3") with the stream's label on the slide |
| `panel-waiting-nested-markdown` | A parent that asks, with bold, inline code, a link and item and decision references (title only) in its title and body, and its three children nested in its card (toggle opened) |
| `waiting-focus-markdown-title` | The focus view on a parent whose title and text are Markdown (inline code in the title, a link in the text) |
| `panel-hidden` | The whole side panel hidden from the top bar toggle: the toggle shows the violet badge with the waiting count |
| `panel-departments` | Departments: Max with a running chat (teal dot), Lena handing over; a closed chat shows nowhere |
| `panel-showmore` | A long waiting text expanded by "Show more" |
| `panel-unparsed-reply` | Reply on the unparsed waiting line: the chip "Replying to:" with the raw line |
| `panel-long-options` | A decide item with option labels over 32 characters: listed as text, each with an "Option a" button named "Option a: {label}" for assistive tech |
| `waiting-focus-ok` | The focus view of "Waiting on you" opened from the header button: the first item ({ok}, high), position "1 of 5", Approve, Decline, Reply, the hint |
| `waiting-focus-child` | The focus view on a child item: "Under ACME-A4" above its text, its own Approve and Decline; the parent's slide before it said "3 items under this one" |
| `waiting-focus-decide` | The focus view on a decide item with a long card: Context (list), all three options in full with RECOMMENDED on b, Recommendation, "Proposed by Max" with the HOLDING chip, link chips (issue, host); the body scrolls under the fixed header and footer |
| `waiting-focus-empty` | The only item approved from the focus view: the empty state with a Close button, and the undo strip ("Approving ACME-A1…") in the footer |
| `panel-undo` | A waiting card 1.5 s into its 4 s undo window: "Approving…", Undo, the shrinking bar |
| `panel-lower` | Same panel scrolled down to the departments |
| `health-green`, `health-syncing`, `health-yellow`, `health-orange`, `health-red`, `health-diverged`, `health-askfix-sent`, `health-pushfail` | The health popover open in each state (too-broad rules in a needs-sync popover, a conflict and a divergence with "Ask Ada to fix it" in red, that button disabled after a click, a failing auto push with "Try again") |
| `health-rules` | Healthy indicator, popover with the one line "8 saved permission rules are too broad", collapsed: Show and Clean up |
| `health-rules-shown` | The same list shown: "Saved on this computer" (long rule cut with an ellipsis, full text in the tooltip) and "From the hq's committed settings" with the chief of staff note and no Clean up |
| `health-rules-confirm` | The inline confirm after Clean up: "Remove 6 rules that are too broad from this org's local settings?", Cancel focused |
| `install-*` | Installing what is missing: Get ready with nothing on the computer (`empty-mac`, `empty-windows`), a download, Git waiting for Apple's window, a failure; the banner with Git missing (`banner-git`) and with a download and a failure (`banner-both`) |
| `blocked-chat-signed-out`, `-no-claude`, `blocked-scheduled`, `blocked-skills` | The fix offered where the person is blocked: the banner and the notice above the composer; the sign-in notice in Scheduled and in Skills. Run at 1280 and, with `SHOTS_WIDTH=960`, at 960 px |
| `prereqs` | Prerequisites screen: Claude Code OK, not signed in, git OK, plugin missing |
| `empty-org` | Org with an empty thread, nothing waiting, no departments |
| `welcome` | No orgs at all: "Create a new org" (primary) and "Open an existing org" |
| `add-menu` | The rail's "+" opened: the two-item menu ("Create a new org", "Open an existing org") |
| `prereqs-checking` | Get ready while the checks run |
| `prereqs-action` | Get ready with a row that needs action |
| `create-start` | The wizard entry (Start step) |
| `create-mode` | The express or advanced choice |
| `create-express-purpose` | An express question step |
| `create-express-summary` | The express summary |
| `create-advanced-name` | An advanced step (name and id) |
| `create-field-error` | A field error under a question |
| `create-gates` | The approval gates step |
| `create-discard` | The discard dialog (safe action is primary) |
| `create-stop` | The stop confirmation during a run |
| `create-permission` | A permission card during a run |
| `create-asking-nonempty` | The asking view with a reply typed |
| `create-done-complete` | The done view, setup complete |
| `*-960` | Variants of the create scenes at 960 wide |
| `create-prereqs` | "Create a new org" when the plugin data cannot be read (`setupData` returns an error): the prerequisites pattern, no steps |
| `create-step` | Step 1 of the wizard (Language and profile): step list, "Step 1 of 13", fixed footer with Back (it returns to the choice of way: the start and mode screens come before step 1) |
| `create-step-error` | Next pressed on step 1 with nothing answered: inline errors under both questions |
| `create-summary` | The Summary after answering every step by clicks and typing (a product company; the hq remote deferred): blocks with Edit, to-dos, the plugin question |
| `create-folder-not-empty` | The folder step with a folder that holds 7 entries: the error, five entries and "+2 more" |
| `create-running` | A run in progress: "Creating Acme Labs", the activity line, elapsed time, two of four milestones ticked from folder facts |
| `create-asking` | The wizard waits for an answer: its message verbatim, the reply box, Yes (primary), No, Send |
| `create-done` | "Acme Labs is ready": check list from the folder facts (plugin not installed with the command, first version saved), "Open Ada" |
| `create-failed` | "The org was not created": the wizard's text verbatim, the answers file, the terminal fallback, Try again, Back to summary |
| `loading` | Org selected, its view never resolves |
| `loading-app` | The org list never resolves (the "Loading" text) |
| `thread-handingover` | Lena's tab selected while she hands over: spinner and name in the tab, "Handing over to Ada" in the head bar |
| `focus-button`, `focus-waiting`, `focus-tab`, `focus-org` | Keyboard focus ring (focus-visible) on the head "Hand over" button, a waiting card's Approve, the first tab and the org tile. Real Tab key events (`sendInputEvent`) from the start of the page until the target has focus |
| `hover-waiting` | Real mouse move over a waiting card's Approve button |
| `thread-sent-images` | Sent messages with one image, several, a file, an image with no text, a long text and a quote; `-edges.json` holds the right edges of the attachments, the bubble and the message column. Run also with `SHOTS_WIDTH=960` |
| `org-chart` | The live org chart (opened from the top bar's Network button, side panel open): this org's shape, You, Ada working with one handoff waiting (her node shows the handoff, the higher status), Max working, Lena with a handoff waiting for Ada, the `app-look.yaml` icons and colours, the legend. The live marks are computed by the renderer from the scene's tabs and threads |
| `org-chart-0` | No departments: the dashed stem and the "No departments yet" placeholder, the shorter first legend line |
| `org-chart-8-panel`, `org-chart-8-nopanel` | 8 departments, side panel open and closed: the package chart wraps its rows by itself, with the legend below |
| `org-chart-5-panel` | 5 departments with the side panel open |
| `org-chart-sample` | A sample org shape with invented names, read with `readOrgChart` from `test/fixtures/org-chart/sample-org/` (Ada, Max and Nora are agent personas, not people), with its `app-look.yaml` |
| `org-chart-look-broken` | The same fixture with an unparseable `app-look.yaml`, copied to a temp folder for the scene: initials on every tile and no error in the UI |
| `org-chart-chips-fold` | Many helpers on one node: the package folds the chips that do not fit into a "+n" chip |
| `org-chart-menu-top` | Max's node menu: its one item, "Open chat" |
| `org-chart-5` | 5 departments, panel closed |
| `org-chart-error` | `org.yaml` unreadable at first load: the error plate with the parser detail and "Ask Ada to fix it"; the side panel has no departments and says "org.yaml could not be read." |
| `org-chart-stale` | `org.yaml` unreadable after a good read: the plate pinned above the last good chart ("Showing the org as of hh:mm") |
| `org-chart-live` | Every status: Max working, Lena handing over, Nora handoff waiting, Otto chat open, Pia agent file missing; Ada's node shows her waiting handoff |
| `org-chart-focus` | Keyboard focus on Max's node (real Tab, then ArrowDown): the focus ring, the tooltip, the `···` button |
| `waiting-problems`, `-long`, `-only` | Problem cards of scheduled tasks in "Waiting on you": failed, paused and changed after one item of the org; long Italian names and a task with no name; problem cards alone. Run at 1280 and, with `SHOTS_WIDTH=960`, at 960 px |
| `waiting-problems-missing`, `scheduled-detail-missing`, `-missing-run` | A run not found: its card, the detail with its banner, and "Run now" asking first |
| `scheduled-list`, `-outside`, `-empty`, `-loading`, `-failed`, `-unavailable`, `-italian` | The Scheduled view (opened from the top bar's clock button, side panel open, page clock fixed, invented tasks): every group with the other tasks open; only tasks outside the org; nothing at all; the first reading; a failed reading with old rows and a task that left the account; not available on the account; long Italian names, long frequencies and the search field. Run with `SHOTS_WIDTH=960` for the narrow window |
| `scheduled-assign`, `scheduled-add-dialog`, `-add-error`, `scheduled-add-card`, `-card-end`, `-card-blocked`, `scheduled-added`, `scheduled-org-chart` | Adding a task of the account: the list's "Assign" and last line, the add-by-link dialog (empty, wrong link), the card in the chief of staff's chat (top, buttons, blocked), the line after adding, and the node menu of the org chart |
| `scheduled-rows`, `-rows-narrow`, `scheduled-empty-owner`, `scheduled-chart-tasks`, `-hover`, `scheduled-chart-none`, `-failed-reading`, `org-chart-tasks-skills-hidden`, `-shown` | The three icons on department rows, the section opened from a clock with no task, the tasks under the chart's nodes (with a `fits` measure: sideways overflow and node places) and beside "Show skills" |
| `scheduled-menu-*`, `scheduled-edit-*`, `scheduled-delete-*`, `scheduled-pause-unconfirmed`, `scheduled-switched-on`, `-detail`, `scheduled-detail-unsaid`, `-words` | Acting on a task: the row menus (on, paused, ended), the time dialog (weekly, every few hours, once with a past time, more runs refused), the delete confirm, its banner and its failure, a pause not confirmed, a task switched on again, and the lines for what Claude did not say or what words cannot say. Run with `SHOTS_WIDTH=960` for the narrow window |
| `tabs` | CoS tab plus Max running, Lena handing over; running tab selected |
| `tab-close-dialog`, `tab-close-dialog-busy` | The x on Max's tab (not handed over): the close dialog with "Hand over to Ada" (focused), "Close without handover" and "Cancel"; the busy variant adds "Its current reply will be stopped." |
| `dispatch-running` | Department liveness: Max has one task running in the background (pulsing dot, short description, elapsed time) and a helper (`reader`) runs under Ada's node; the panel row lists the task |
| `dispatch-parallel` | Two tasks running for Max ("2 tasks working" with the oldest time on the node, one line each in the panel) and one `unknown` task for Lena ("Unknown", tooltip explains) |
| `dispatch-row-no-time` | A department row and a helper whose dispatch has an unknown time: "Unknown: <task>", no time and no trailing comma |
| `dispatch-done` | A finished task: the toast "Max finished: ..." with its button, the done mark and the duration on the node and in the panel row |
| `settings` | The Settings view (full window, replaces the chat area): the org switcher and the sections in the 220 px left column, General selected (default effort, default CoS model, auto push, the "applies from the next message" line) |
| `settings-permissions` | Settings, Permissions: mode radios, "Allowed by this hq" (one rule marked "Too broad: Claude Code can still apply it"), "Saved with Always allow" with a Remove button on each, "Denied" from the hq and from the user, read-only |
| `settings-permissions-lower` | The same section scrolled to the bottom: the "Denied" list, hq rules and the user's own (marked as such), no buttons |
| `settings-general`, `settings-general-reduced-motion`, `skill-detail`, `skill-editor`, `skills-dialog-delete` | Screen-named copies of `settings`, `skills-detail` and `skills-edit`, and the delete-a-draft confirm on the Skills detail |
| `skills-rows`, `skills-rows-open`, `skills-rows-960`, `skills-rows-narrow` | The skills list with every kind of line under a row (copy, adapted, original changed, draft, copy of a copy, long org name, missing original, same name twice): default, more copies shown, the smallest window, and a list under 560 px |
| `settings-about` | Settings, About: app, Claude Code (and its supported range), plugin installed and latest (latest unknown), the org's framework version, the hq folder |
| `settings-connectors` | Settings, Connectors: the three muted lines (requests go to the chief of staff, chats run without connectors, no user or account connectors listed), Max with two chips (one marked "not in agent file") and Lena (advisory, "Read-only tools only", none granted), "Forbidden for this org", "Available in this hq" |
| `settings-connectors-request` | The same section with Max's "Request a connector" form open: a connector picked, a reason typed, "Send to Ada" enabled |
| `settings-connectors-catalog-failed`, `-signin-failed` | A failed sign-in: on a catalog service ("Try again") and in the list of the org's chats |
| `settings-org-switch` | Settings opened on the second of the three orgs (ACME, BOLT, KITE; the main window's org is BOLT): the switcher shows BOLT and General shows that org's own values |
| `composer-model-resolved` | Footer under the composer: the picker reads "Opus 5.6 High", names and levels from the sample list in `test/renderer/model-picker-sample.ts` |
| `settings-model-pinned` | Settings, General, with a model pinned as the org default: the picker field shows it and the note reads "Pinned for this org: Opus 5.5" |
| `picker-open`, `picker-effort`, `picker-more`, `picker-loading`, `picker-failed`, `picker-outside` | The model and effort picker: menu, Effort submenu, More models submenu (current model in it), list being read, list not read (with Try again), a model outside the list. Each also as `-960` (960 x 600) |
| `toast` | A notice toast (the handoff toast) |
| `media-dispatch` | Landing page scene, recorded: "redo the pricing page" is typed to Ada and sent; the reply streams and Max shows as running |
| `media-approve` | Landing page scene, recorded: Approve on ACME-A2, the undo window, the item leaves the list |
| `media-scene-org-chart` | Landing page scene, recorded 6 s loop: the org chart with Max, Lena and Nora changing status (chat open, working, handing over, handoff waiting) and back |
| `media-scene-department-chat` | Landing page scene, recorded: Max finishes a task, the pointer presses Hand over, "Handing over to Ada" |
| `media-scene-orgs` | Landing page scene, recorded: the pointer switches ACME, BOLT, KITE, ACME in the rail, each with its own thread and waiting list |
| `media-skills-add` | Social clip, recorded (960 x 960, 11.6 s, no toasts): Skills view, "Write a new skill" typed in, Connect to the chief of staff, the new row with its "Copy in ACME" line and avatar, hovered. Mock keeps the writes (`skills.live`) |
| `timeline-closed-1440` | Chat timeline, closed: the 56 px column with two-line period labels and the teal bar on the period in view, the sticky topic line, side panel hidden. Page clock fixed at 10 Dec 2026 (`now`), data in `timeline-data.ts` |
| `timeline-open-1440` | The 360 px docked panel with the side panel open: header, search box, "This week" open with lines, a stale line and a "Picked up from" link, summaries clamped on the closed rows |
| `timeline-open-1280` | 1280 x 800, side panel hidden: the panel restored open at launch (saved `timelineOpen`), docked |
| `timeline-overlay-1000` | 1000 px with the side panel open: no room to dock, the panel floats over the chat with its shadow, opened from the "November" column button |
| `timeline-more` | November opened as weeks: the 9-15 Nov week lists 6 topics and "and 3 more topics" |
| `timeline-search` | "beta" typed: "12 topics found", highlighted matches in titles and message snippets, "Show 5 more topics" (1440 x 980) |
| `timeline-no-filter` | The stream chips under the search box, none on, with "+N" and "No stream"; the waiting cards beside it show the same streams in the same colors. Invented streams, one closed, one topic in two |
| `timeline-two-on` | Two streams on: the counts of the periods, the empty periods hidden, "{n} of {total} topics. Show all" |
| `timeline-filter-search` | One stream on and "price" typed: results of that stream only, "Show all" after the count |
| `timeline-no-match` | One stream on and a search with no result in it: "No topics match. Show all" |
| `timeline-floating-960` | 960 px wide: the floating panel over the chat, opened from a column button, one stream on |
| `timeline-more-open` | The "+N" popover open over the panel's list, with the streams that do not fit in the chip rows |
| `timeline-jump` | After a click on "Beta price" in the October rows: the chat lands on it under the sticky "October / Beta price" line, the row flashing |
| `timeline-it-content` | Italian chat content with the app's English labels: Italian topic titles, lines and written summaries as written; "Timeline", "This week", "November", "Nov" and "and 3 more topics" in English |
| `timeline-tooltip` | Keyboard focus on the November column button: its tooltip (name, summary, count) |
| `timeline-department` | A department chat: no column, no sticky line |
| `timeline-topic-actions-1280`, `timeline-topic-actions-960` | The two actions on topic rows (docked at 1280, floating at 960): a long title cut at two lines, "Office move" with no message ("Not in this chat"), a "Picked up from" that works and one that does not; at 960 `-thisweek` and then the week of 9-15 Nov nested in its month |
| `timeline-topic-details-960`, `timeline-topic-details-unavailable` | The topic details dialog over the floating panel: a topic of this week, and the one with no messages here |
| `chat-topic-links-1280`, `chat-topic-links-960` | A reply with topic links inside sentences and in a list: available, unavailable, unknown (plain text), a long title that wraps |
| `timeline-empty` | The panel open on a chat with no topics |
| `rail` | Three orgs in the rail, second active with badge 3, third unavailable |
| `chat-ticks-1280`, `chat-ticks-960` | Sent messages with delivery ticks (two taken in, one queued with "Stop and replace") while a turn runs |
| `chat-attachments-1280`, `chat-attachments-960` | Composer with a video, an audio and a PDF chip (file kind icons) and the "videos are not read natively" note |
| `chat-item-codes-1280`, `chat-item-codes-960` | A reply with item codes (`ACME-A4`, `ACME-A5`, `ACME-A6`) and a `coa:item` link rendered as links, the waiting list beside it |
| `chat-timeline-closed-1280`, `chat-timeline-closed-960` | Timeline rail closed (period column), side panel hidden |
| `chat-timeline-weeks-1280`, `chat-timeline-weeks-960` | Timeline panel with November opened as weeks and "and 3 more topics" (docked at 1280, floating at 960) |
| `usage-stale-1280`, `usage-stale-960` | Top bar usage chips (normal look) after a refresh click that fails (`usageRefresh: 'failed'`) |
| `look-icon`, `look-colour`, `look-picture-crop` | Change look dialog for Max, one tab each; the crop scene drops an 800 x 600 picture on the Picture tab. Run with `SHOTS_WIDTH=960` for the narrow variant |
| `streams-panel`, `-256`, `-480`, `-all`, `-all-256` | The Streams section (an invented bakery, page clock fixed): 8 streams with the first five shown, at side widths 300, 256 and 480; all of them |
| `streams-banner-offer`, `-offer-256`, `-running`, `-paused`, `-failed`, `-ready`, `-nothing`, `streams-empty`, `-loading`, `-unreadable`, `-one-unreadable` | The banner that works out the first streams, in each state; the section empty, on its first read, with the folder unreadable and with one stream unreadable |
| `streams-estimate`, `-choose`, `-choose-34` | The estimate dialog; the choose dialog with 12 suggestions and 3 ticked, and with 34 and an incomplete list |
| `streams-view`, `-view-narrow`, `-view-empty`, `-view-loading`, `-view-unreadable`, `-view-gone` | The view of one stream |
| `streams-summary`, `-long`, `-long-all`, `-narrow`, `-changed` | The view of a stream with a summary: three lines, two questions and newer events; five long lines before and after "Show full summary"; the narrowest center column (960 px window, wide side panel); events changed since it was written |
| `streams-closed-toast`, `streams-focus` | The toast with Undo after closing a stream; the focus view opened from a stream ("Back to stream") |
| `hand4-*` | Final-fix review scenes (launch, org switch with the Departments section open and folded, folds, skills open and filter, a long skill page, the CEO picture in chat, timeline date pills and clicks, rail fade, inline ticks, side panel hover, chat scrollbar edges, focus view with long options, the unknown dispatch row): same `measure` / sampler / `snap` steps; `looksByOrg` in a scene's state feeds `getLooks` per org |
| `hand2-*` | Review scenes with measurements and motion frames: a `measure` step writes `<scene>-<name>.json` (DOM boxes), `snap` writes `<scene>-<label>.png`, `sampleStart` / `sampleStop` and `bootSample` write per-frame rows. Run them without `REDUCED` to see motion |
| `topbar-warning-<960, 1100, 1280>-<2, 3>chips` | A long add-on warning in the top bar (the background install failed), with 2 and 3 usage chips and the Scheduled toggle: `-closed` and, after a click on Details, `-open` (PNG and JSON: name and message widths, every top bar control inside the window and clickable, bar height, sideways scroll, the panel) |
