<p align="center">
  <img src="docs/media/logo-lockup.svg" width="380" alt="ceo-of-agents logo: an org tree, you at the top, then the chief of staff, whose three branches land as commits on a git line, next to the name ceo-of-agents">
</p>
<h1 align="center">CEO of Agents</h1>

<p align="center">
  <b>The desktop app for ceo-of-agents: talk to your chief of staff, approve what waits on you and watch your departments work.<br>One window, on your own Claude Code.</b>
</p>

<p align="center">
  <a href="https://github.com/ceo-of-agents/ceo-of-agents-desktop/releases/latest"><img src="https://img.shields.io/github/v/release/ceo-of-agents/ceo-of-agents-desktop?label=Download&style=for-the-badge&labelColor=0F172A&color=A78BFA" alt="Download CEO of Agents"></a>
</p>
<p align="center">
  <sub>macOS 13+ (Apple silicon) · Windows 10/11 (early) · Claude Code 2.1.326 or later · free and open source (MIT)</sub>
</p>

<p align="center">
  <img src="docs/media/hero.png" width="900" alt="The CEO of Agents window: on the left, the list of orgs; in the middle, a conversation with the chief of staff, Ada, with a formatted reply and a finished task summary; on the right, the Waiting on you list with three items: a decision, a to-do under it and an approval">
</p>

## What it does

[ceo-of-agents](https://github.com/ceo-of-agents/ceo-of-agents-core) is a Claude Code plugin that runs your work like a small company: you are the CEO, a chief of staff routes the work, departments do it, and every decision is written down in a git repo you own, the hq. This app gives that company a window.

- **[One thread with your chief of staff](#one-thread-with-your-chief-of-staff)**: one conversation that keeps going across days; your chief of staff answers or sends the work to a department.
- **[Waiting on you](#waiting-on-you)**: every approval and decision in one list. Approve, decline or pick an option in one click, with undo.
- **[Approve before anything runs](#approve-before-anything-runs)**: Claude Code's own permission prompts show up as cards.
- **[Department chats](#department-chats)**: talk to a department directly; chats run side by side and end with a handoff.
- **[A live org chart](#a-live-org-chart)**: your departments, their models and who is working right now.
- **Results beside the chat**: finished documents and pictures open next to the conversation; local web pages do too, on macOS only.

Nothing important happens without your OK: your org's approval rules still apply, and the top bar shows at a glance whether your hq is in sync.

## See it in action

https://github.com/user-attachments/assets/cf888fe1-a718-4663-a71d-be61ef01f2c1


## Install

**[Download CEO of Agents](https://github.com/ceo-of-agents/ceo-of-agents-desktop/releases/latest)** from the Releases page: `CEO-of-Agents-<version>.dmg` for macOS, `CEO-of-Agents-<version>-Setup.exe` for Windows.

### macOS

1. Download the `.dmg`.
2. Open the `.dmg` and drag **CEO of Agents** into Applications. The first time you open it, macOS blocks it because the app isn't notarized by Apple yet: click **Done**, then go to **System Settings › Privacy & Security**, scroll to Security and click **Open Anyway** next to "CEO of Agents". From then on it opens normally.
   Prefer the Terminal? A copy downloaded with the GitHub CLI opens without this step:
   ```sh
   gh release download -R ceo-of-agents/ceo-of-agents-desktop -p 'CEO-of-Agents-*.dmg'
   ```
   Or, after copying the app to Applications:
   ```sh
   xattr -dr com.apple.quarantine "/Applications/CEO of Agents.app"
   ```
3. Sign in to Claude Code (`claude`, then `/login`) if you haven't.
4. Open your hq folder, or create a new org from the app.

### Windows (early)

Windows support is new: it is tested in CI only so far. Please [report issues](https://github.com/ceo-of-agents/ceo-of-agents-desktop/issues).

1. Download and run the `Setup.exe`. It installs for your user only, no administrator rights needed. The installer is not signed, so Windows may show "Windows protected your PC": click **More info**, then **Run anyway**.
2. Install Claude Code (the native build) in PowerShell: `irm https://claude.ai/install.ps1 | iex`, then sign in (`claude`, then `/login`).
3. Install [Git for Windows](https://git-scm.com/download/win) if you don't have it.
4. Open your hq folder, or create a new org from the app.

**Updates (macOS).** When a new version is out, an **Update app** button appears in the top bar (no other tool is needed: the app reads the newest release from GitHub and checks the downloaded file before installing it; the GitHub CLI, `gh`, is only a fallback on networks where the direct way fails). You can also download the new `.dmg` from the latest release. In-app update is macOS only for now; on Windows, download the new `Setup.exe` and run it over the old install.

---

## One thread with your chief of staff

<p align="center">
  <picture>
    <source media="(min-width: 700px)" srcset="docs/media/dispatch.gif">
    <img src="docs/media/dispatch-still.png" width="900" alt="Animation: you ask the chief of staff to redo the pricing page; the chief of staff replies that it sent the work to the engineering department, which is shown as working">
  </picture>
</p>
<p align="center"><sub><b>Ask, and it routes</b>: your chief of staff sends the work to engineering and tells you when the handoff is in.</sub></p>

Talk in plain language. Each message goes to your own Claude Code, running in your hq folder. Your chief of staff answers, or sends the work to a department and tells you when it is done. The thread keeps going across days; a fresh Claude Code session starts behind it when it needs to.

| You type | What happens |
|---|---|
| `What's waiting on me?` | Your chief of staff lists what needs your OK, with its codes. |
| `Ask engineering to redo the pricing page.` | The work goes to the engineering department; you see it working, then its handoff. |
| `Approve ACME-A2.` | Your chief of staff carries out exactly that and records it in the hq. |
| `Brief.` | A dated brief of what changed, saved in the hq. |

## Waiting on you

<p align="center">
  <picture>
    <source media="(min-width: 700px)" srcset="docs/media/approve.gif">
    <img src="docs/media/approve-still.png" width="900" alt="Animation: in the Waiting on you list you approve an item; an undo bar counts down for four seconds; the item leaves the list and the counter drops by one">
  </picture>
</p>
<p align="center"><sub><b>One click, with undo</b>: approve, and you have four seconds to change your mind.</sub></p>

Everything that needs you sits in one list, read from your hq: approvals, decisions and their options. Approve, decline, pick an option or reply; your chief of staff carries it out and records it. To go through a long list, the focus view shows one item at a time.

<p align="center">
  <img src="docs/media/focus-view.png" width="900" alt="The focus view: one decision card in the middle of the window, with its question, three options and a recommended one">
</p>
<p align="center"><sub><b>Focus view</b> (⌘⇧F): one item at a time, with its options and the recommended one.</sub></p>

## Approve before anything runs

<p align="center">
  <img src="docs/media/permission.png" width="900" alt="A permission card in the conversation: Claude Code asks to run git push origin feat/x, with the buttons Allow, Always allow and Deny">
</p>
<p align="center"><sub><b>Permission cards</b>: allow once, always allow a narrow rule, or deny.</sub></p>

When Claude Code asks for permission, the app shows its prompt as a card in the conversation. Your Claude Code permission rules and your org's approval rules stay in charge.

## Department chats

<p align="center">
  <img src="docs/media/department-chat.png" width="900" alt="A chat with the engineering department, Max, with a reply and the Hand over to Ada button in the tab bar">
</p>
<p align="center"><sub><b>Hand over to Ada</b>: when you are done, the result goes to your chief of staff.</sub></p>

Open a chat with one department for longer work. Chats with different departments run side by side. When you are done, the **Hand over to Ada** button (the name is your chief of staff's) passes the result to your chief of staff, so nothing gets lost.

## A live org chart

<p align="center">
  <img src="docs/media/org-chart.png" width="900" alt="The org chart: you at the top, the chief of staff Ada below, and three departments with their model, helpers and skill count; engineering is working and one handoff waits for Ada, with a Show skills switch and a Back to chat button">
</p>
<p align="center"><sub><b>Org chart</b> (⌘⇧O): who reports to whom, which model each one uses, who is working, where a handoff waits and how many skills each one has (turn on <b>Show skills</b> to see them).</sub></p>

## Requirements

- macOS: a Mac with Apple silicon, macOS 13 (Ventura) or later. This minimum comes from the Electron version the app is built on (Electron 44 and later need macOS 13); older versions are not tested.
- Claude Code, installed and signed in with your own account, version 2.1.326 or later. The app checks the version at launch and tells you if yours is outside the supported range. Claude Code signs in on Anthropic's own page; an API key also works.
- Windows (early): Windows 10 or 11, the native Claude Code build and [Git for Windows](https://git-scm.com/download/win).
- git (on macOS, Apple's command line tools: `xcode-select --install`).
- An hq set up with the [ceo-of-agents plugin](https://github.com/ceo-of-agents/ceo-of-agents-core), or create a new org from the app.
- Optional: the GitHub CLI (`gh`), signed in, only as a fallback for in-app updates on networks where the direct way fails.

## Your account and your data

- **Your Claude Code, your sign-in.** The app drives the Claude Code you already use. It never asks for a password or an API key, never reads your credentials and never calls the Claude API itself. Your plan, your limits and your permission rules stay as they are.
- **Local.** Chats and settings stay on your computer. The app changes your hq only through your chats, what you do in its own screens (such as setting a picture, adding a skill, or creating or closing a stream) and, if you turn it on, an automatic push of the hq.
- **Independent.** CEO of Agents is an independent open-source project. It is not made by, affiliated with or endorsed by Anthropic. Claude Code is a product of Anthropic.

## Part of ceo-of-agents

The app is a window on the [ceo-of-agents plugin](https://github.com/ceo-of-agents/ceo-of-agents-core) for Claude Code, which sets up your org, its approval rules and its hq. What the plugin does, in short:

https://github.com/user-attachments/assets/4908a78b-c24e-4bcd-ab51-a64db12b38a9

## Build from source

Needs Node.js 20 or later.

```sh
npm install
npm start
```

To build a local app and disk image (unsigned): `npm run package:mac`, output in `out/`. On Windows, `npm run package:win` builds the installer (needs NSIS).

See [CLAUDE.md](CLAUDE.md) for the architecture and [CONTRIBUTING.md](CONTRIBUTING.md) for how to contribute.

## License

MIT. See [LICENSE](LICENSE).

The Windows app includes Python, under its own licence: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
