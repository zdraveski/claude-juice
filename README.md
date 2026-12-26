<div align="center">

# juice: usage limits as batteries

**See your Claude Code and Antigravity CLI limits as batteries, and get warned before they run out.**

Free and unofficial. Not made by Anthropic or Google.

[![Tests](https://github.com/zdraveski/claude-juice/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/zdraveski/claude-juice/actions/workflows/test.yml) [![Latest release](https://img.shields.io/github/v/release/zdraveski/claude-juice?label=release)](https://github.com/zdraveski/claude-juice/releases/latest) [![License: MIT](https://img.shields.io/github/license/zdraveski/claude-juice)](LICENSE) ![node >=24](https://img.shields.io/badge/node-%3E%3D24-339933) ![Windows, macOS, Linux](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey) ![dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen)

[Install](#install) · [Try it in your browser](https://zdraveski.github.io/claude-juice/web/) · [Guide](docs/guide.md) · [Commands](docs/commands.md) · [FAQ](docs/faq.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
  <img src="docs/images/hero-light.png" alt="A terminal window with juice under the prompt: Memory 64% and Session 47% in green, Weekly 52% in amber with ! and a reset time, Fable 41% in violet.">
</picture>

juice is a zero-dependency status line for **Claude Code** and **Antigravity CLI (`agy`)**, plus standalone terminal dashboards for **tmux, Starship and scripts**. It turns your limits into batteries under the prompt, turns a battery amber then red when your pace (or a sudden burn burst) heads for empty, and tells you when it resets.

- **Session** is your 5-hour limit and **Weekly** is your weekly limit (tracked separately for Gemini and third-party (3P) models such as Claude, GPT, and DeepSeek in Antigravity CLI).
- **Memory** is how full this chat is, with optional **Tokens** (`128k/200k`), **Folder**, **Duration**, and zero-spawn **Git branch** (read straight from `.git/HEAD`).
- **Fable** (Claude Code) is the separate weekly limit for the Fable model; **Budget** shows enterprise spend limits (`$314/$500`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/before-after-dark.png">
  <img src="docs/images/before-after-light.png" alt="A status line without limits shows only the model and folder. The same window with juice shows Memory, Session, Weekly and Fable batteries, with Weekly in amber and its reset time.">
</picture>

## Highlights (2.0 & 2.1)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/terminal-forms-dark.png">
  <img src="docs/images/terminal-forms-light.png" alt="Juice 2.0 highlights: Two-row Developer look with zero-spawn folder, git branch, tokens and duration; Antigravity CLI with Gemini 4 Neon and critical 3P Session alert; and standalone juice status dashboard and --oneline bar.">
</picture>

- **Named profiles, burn timeline & proactive alerts (new in 2.1)**: Save and switch custom setups with `juice profile save|use|list|delete`, inspect local rolling burn curves & `%/hr` rates with `juice history`, opt into once-per-escalation `notify=bell|os` threshold alerts, and monitor both hosts live via `juice status --all --watch --history` or script exit codes with `--check`.
- **Full Antigravity CLI (`agy`) parity**: Separate Gemini and 3P quota buckets, clear `3P` pool labels, automatic critical secondary-pool alerts, one-command `agy plugin import claude`, and host-aware `/juice looks`, `/juice customize` and `/juice doctor`.
- **Two-row `stack` layout & zero-spawn metadata**: Built-in `folder`, `branch` (`.git/HEAD`, `< 0.3 ms`, zero shell spawns), `tokens` (`128k/200k`), and `duration` (`14m`)—built for 80–110 column split panes and tmux.
- **20 battery shapes & 18 looks**: Includes `spark` (rolling burn-velocity sparkline), `vu` (audio VU meter), `fuse` (burning fuse), and `ascii` (pure 7-bit ASCII) shapes, plus `split`, `dev`, and `pulse` looks.
- **Standalone terminal forms (zero LLM tokens)**: Run `juice status` (visual battery dashboard, `--all`, `--watch`, `--check`, `--history`), `juice status --oneline`, `juice status --tmux`, `juice status --json`, `juice history`, `juice looks --color`, and `juice preview --width 80`.
- **Burst pace detection, 24-hour clocks & sensitivity presets**: Rolling burn-burst warnings catch sudden spikes after idle days; pick `clock=24h`, `resets=countdown|clock`, `alerts=early|default|late`, and `notify=off|bell|os`.
- **Interactive Web Customizer + Quota & Pace Simulator**: Live width scrubber (50–180 cols + `80`/`110`/`Full` presets), Stress test, expandable **Simulate quota & pace** sliders (test green → amber → red and burst spikes live), Claude Code / Antigravity host switcher, custom contrast auto-fix, self-hosted monospace fonts, Command Import, and live `motion=on` climb preview.

## Is it for you?

- You use **Claude Code** (Pro, Max, Gateway/Budget, or API key) or **Antigravity CLI (`agy`)** in a terminal on Windows, macOS or Linux.
- Terminal only: juice does not draw a live status bar in the Claude desktop app, the Antigravity desktop app chat UI, or the VS Code chat panel (though `/juice` commands still work in Antigravity Desktop chat to inspect or configure your CLI status line).
- You have **Node 24 or newer** (`node --version` checks yours).

## Install

### Claude Code

Type these into Claude Code, one at a time:

```
/plugin marketplace add zdraveski/claude-juice
/plugin install juice@juice
/reload-plugins
/juice setup
```

### Antigravity CLI (`agy`)

If you already installed juice in Claude Code, import it in one command (no git clone needed):

```bash
agy plugin import claude
```

Otherwise, install the contents of the `plugin/` folder (not the repo root) into `~/.gemini/config/plugins/juice` (or `~/.agents/plugins/juice`, or `AGY_GLOBAL_CONFIG_DIR/plugins/juice`)—for example, from a clone of this repo run:

```bash
agy plugin install ./plugin
```

Then type inside `agy`:

```
/juice setup
```

Setup saves a copy of your current status line first, then switches to juice. The batteries fill in after the first reply. To undo it anytime, `/juice restore` puts your old status line back.

[Try it in your browser first, nothing to install.](https://zdraveski.github.io/claude-juice/web/)

[![The live customizer 2.0: click a look, scrub width, fine-tune it, then copy one command](docs/images/customizer.gif)](https://zdraveski.github.io/claude-juice/web/)

## What the colours mean

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/colours-dark.png">
  <img src="docs/images/colours-light.png" alt="Green means plenty left, amber with ! means a bit fast, violet is Fable while fine, and red with !! means nearly out and says when it runs out.">
</picture>

- **Green**: plenty left. A thin line on the battery marks an even pace.
- **Amber with `!`** (or the face, shape or edge you picked): going fast or burning in a burst—at this pace you will use most of it before it resets.
- **Red with `!!`**: nearly empty, or heading for empty before the reset.

An amber or red battery on track to run out also says when, for example `runs out ~4:04 PM · resets in 2h 10m` (or `~16:04` with `clock=24h`). The [guide](docs/guide.md#what-the-batteries-mean) has the exact rules.

Session, Weekly and Memory come directly from Claude Code or Antigravity CLI. On Claude Code, Fable comes from one optional background lookup to Anthropic (`api.anthropic.com`), so it may stop working if that changes while the others keep working.

## Make it yours

Pick one of **18 ready-made looks**, **7 layouts** (including Two-row `stack`), **14 colour sets** (or custom `#rrggbb`), **6 battery skins**, and **20 shapes**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/looks-grid-dark.png">
  <img src="docs/images/looks-grid-light.png" alt="Six of the 18 ready-made looks as cards: Juice, Split pane, Developer, Burn pulse, Spotlight and Capsule.">
</picture>

Type `/juice` in chat (or run `juice` directly in your terminal with zero LLM tokens):

```
/juice looks                       # list all 18 looks, numbered
/juice look 16                     # switch to Split pane (two rows)
/juice use the developer look      # folder, git branch, tokens & batteries
/juice set clock=24h alerts=early  # 24-hour clock & earlier warnings
/juice status                      # local usage & pace dashboard
/juice my terminal is light        # if the text is hard to read
```

**Running `juice` from a terminal**: `/juice setup` writes an update-proof CLI launcher to `~/.claude/juice.mjs` (Claude Code) or `~/.gemini/antigravity-cli/juice.mjs` (Antigravity CLI), so tmux, Starship and shell aliases keep working across plugin updates—see [Running `juice` from a terminal](docs/commands.md#running-juice-from-a-terminal).

Use juice outside chat too:

```bash
juice status                       # rich dashboard (zero tokens)
juice status --tmux                # native tmux status-right bar
juice status --oneline --width 60  # Starship / shell prompt
juice status --json                # Waybar / SketchyBar / scripts
juice looks --color                # truecolor previews in your own terminal
```

All commands are in [docs/commands.md](docs/commands.md). Every look, layout, shape and colour set is in the [guide](docs/guide.md).

The pictures here show rounded battery ends (on automatically in VS Code, Kitty, WezTerm and Ghostty). Other terminals show plain ends until `/juice use round ends` turns them on.

## Safe to try

- Setup saves your old status line first. `/juice restore` puts it back. All files stay inside your Claude (`~/.claude`) or Antigravity (`~/.gemini/antigravity-cli`) folder.
- **Privacy**: Zero telemetry, zero analytics, zero external font requests in the customizer. The only network request juice ever makes is one optional usage lookup to `api.anthropic.com` on Claude Code while Fable is on—only after you say yes.
- **Fast & zero dependencies**: Adds ~60 ms on top of Node startup (tracked against a <= 75 ms budget with `node scripts/bench.js`, reported in CI). Built-in git branch reads `.git/HEAD` directly in `< 0.3 ms` with zero shell spawns.
- Open source under MIT. Over 700 automated tests, dual-host E2E checks, and Playwright browser checks run in CI on Windows, macOS and Linux.

[Privacy](docs/privacy.md) has the details, with links to the exact code.

<details>
<summary>Update, fix or remove juice</summary>

- **Update (Claude Code)**: open `/plugin`, pick juice, update it, then restart Claude Code.
- **Update (Antigravity CLI)**: re-run `agy plugin install ./plugin` (or replace `~/.gemini/config/plugins/juice` with the updated `plugin/` contents), then restart `agy`. [What's new](CHANGELOG.md) lists each version.
- **Fix**: type `/juice doctor` (or `juice doctor --json`). [Troubleshooting](docs/troubleshooting.md) covers common problems and uninstalling on both apps.
- **Reset or move settings**: `/juice reset` restores visual defaults (keeping Fable and badges); `/juice export` and `/juice import` move settings cleanly between machines.

</details>

## Help

[Bug report](https://github.com/zdraveski/claude-juice/issues/new?template=bug_report.yml) (include what `/juice doctor` says) · [Discussions](https://github.com/zdraveski/claude-juice/discussions) · [Security](.github/SECURITY.md) · [Contributing](.github/CONTRIBUTING.md) · [Privacy](docs/privacy.md) · [Troubleshooting](docs/troubleshooting.md)
