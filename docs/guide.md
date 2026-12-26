# The juice guide

[juice](../README.md) · [Guide](guide.md) · [Commands](commands.md) · [FAQ](faq.md) · [Badges](badges.md) · [Troubleshooting](troubleshooting.md) · [Privacy](privacy.md)

How to read juice, and every way to customize it for Claude Code, Antigravity CLI (`agy`), and standalone terminal bars. New here? [Install juice first](../README.md#install).

## Start here

- Each battery is one limit. The fuller it is, the more you have used (except Fuel tank, which empties as you work).
- Green is fine, amber with `!` is going fast (or burning in a burst), red with `!!` is nearly out.
- Change anything in chat with `/juice` in plain words, or run `juice` directly in your terminal with zero tokens. [Commands](commands.md) lists everything.

[The batteries](#what-the-batteries-mean) · [Looks](#ready-made-looks) · [Layouts](#seven-layouts) · [Colours](#colour-sets) · [Battery style](#battery-style) · [Warning marks](#warning-marks) · [Standalone terminal forms](#standalone-terminal-forms) · [How the numbers are worked out](#how-the-numbers-and-colours-are-worked-out) · [By system](#by-system)

## What the batteries mean

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/anatomy-dark.png">
  <img src="images/anatomy-light.png" alt="The whole status line with its six default parts numbered: model, effort, memory, session, Fable and weekly.">
</picture>

| Part | What it shows |
|:---|:---|
| Model & Effort | Active model and thinking effort (1 step `low` to 5 steps `max`). |
| Folder & Git branch *(opt-in)* | Current workspace basename and git branch read straight from `.git/HEAD` (zero shell spawns, `< 0.3 ms`). |
| Memory & Tokens *(tokens opt-in)* | How full this chat's context window is (`64%`), plus optional compact token count (`128k/200k` or `330k/1M`). |
| Session | Your 5-hour limit. On Antigravity CLI, prefixed `3P Session` when using third-party models alongside Gemini. |
| Fable *(Claude Code)* | Separate weekly limit for Fable (or another scoped weekly model limit). Shares Weekly's reset countdown when they match. |
| Weekly | Your weekly limit (prefixed `3P Weekly` on Antigravity CLI when using 3P models alongside Gemini). |
| Budget *(Gateway)* | Company spend limit with `$used/$limit` (for example `$314/$500 monthly`). |
| Duration *(opt-in)* | How long this session has run (`14m`, `1h 20m`). |

Reset times default to `in 1h 31m` under a day and `Sat 7:20 PM` beyond a day. Switch to 24-hour time with `/juice set clock=24h`, or lock wording with `resets=countdown` or `resets=clock`.

### How the colours work

- **Green**: plenty left. A thin line on the battery marks even pace.
- **Amber with `!`**: linear pace or a recent burn burst will use most of the limit before it resets.
- **Red with `!!`**: nearly empty, or past the floor and heading for empty before the reset.
- **Violet** (Claude Code): Fable while fine; turns amber/red when fast or low.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/colours-dark.png">
  <img src="images/colours-light.png" alt="Four batteries in four states: green with a pace line, amber with !, violet for Fable, and red with !! saying when it runs out.">
</picture>

A used-up limit always shows even in a look that omits it. On Antigravity CLI, if your inactive quota pool (for example Gemini while using a 3P model, or 3P while using Gemini) becomes critical (`!!`, following your `alerts=` setting — 90% used or running out early by default), juice surfaces it automatically so you aren't blindsided.

## Ready-made looks

A look sets layout, colours, what shows, order, cost, reset times and battery ends in one go. `Sand` also sets `battery=sand` and `Burn pulse` sets `battery=spark`; picking any other look puts those two back to `glossy` (other battery styles you picked yourself stay as they are).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/looks-dark.png">
  <img src="images/looks-light.png" alt="All 18 ready-made looks, numbered as /juice look takes them, each showing Session and Weekly.">
</picture>

Type `/juice look 16` to switch to number 16 (`Split pane`), or `/juice looks` (`juice looks --color` in a terminal) to see all 18.

<details>
<summary>All 18 looks</summary>

| # | Look | What it is |
|:---|:---|:---|
| 1 | Juice | Standard single-row status bar. |
| 2 | Just the basics | Two batteries and nothing else. |
| 3 | Spotlight | Tightest-first: most urgent battery is big, rest shrink to numbers. |
| 4 | Everything | Panel: one row per battery with full detail and cost. |
| 5 | Retro phone | Signal bars in cool Frost colours. |
| 6 | Quiet | Grey until something needs attention. |
| 7 | Night owl | Neon signal bars for dark terminals. |
| 8 | Easy to see | Big, high-contrast Spotlight. |
| 9 | Colour-blind friendly | Blue, amber and red tested across protanopia, deuteranopia and tritanopia. |
| 10 | Works everywhere | Plain ends for older terminals. |
| 11 | Cost watcher | Shows session value/cost beside limits. |
| 12 | Fable first | Leads with Fable in Candy colours. |
| 13 | Capsule | Rounded pills that fill with colour when warning. |
| 14 | Road trip | Fuel tank showing what is left. |
| 15 | Sand | Braille hourglass batteries in High contrast. |
| 16 | Split pane | Two-row `stack` with folder and git branch—built for 80–110 col panes and tmux. |
| 17 | Developer | Two-row `stack` with folder, git branch, token count and session duration. |
| 18 | Burn pulse | Rolling `spark` sparkline gauges in Sunset colours. |

</details>

## Seven layouts

| Layout | Setting | What it does |
|:---|:---|:---|
| Status bar *(default)* | `layout=bar` | Everything on one line with dividers. Supports all skins & shapes. |
| Two-row | `layout=stack` | Context, folder, branch and cost on row 1; batteries on row 2. Collapses cleanly to 1 row when narrow. Supports all skins & shapes. |
| Tightest first | `layout=focus` | Most urgent battery gets big; the rest shrink to numbers. Supports all skins & shapes. |
| Classic segments | `layout=segments` | Five signal bars per battery. |
| Panel | `layout=panel` | One row per battery with aligned columns. |
| Capsules | `layout=pills` | Rounded capsules that stay dark when fine and fill when warning. |
| Fuel tank | `layout=tank` | Shows what is left (`53% left`) instead of what is used. |

## Colour sets

14 sets: **Claude**, **Frost**, **Calm**, **Colour-blind safe** (`safe`), **High contrast** (`bold`), **Ocean**, **Midnight**, **Vampire**, **Candy**, **Forest**, **Sunset**, **Solar**, **Rose**, and **Terminal** (your terminal's 16 ANSI colours). Every fixed set meets WCAG AA (4.5:1+) on both dark and light backgrounds, or make your own `#rrggbb` palette in the customizer.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/colour-sets-dark.png">
  <img src="images/colour-sets-light.png" alt="All 14 colour sets, each with three batteries: plenty left, going fast and nearly out.">
</picture>

## Battery style

In `bar`, `focus` and `stack`, pick any of **6 skins** (`glossy`, `classic`, `outline`, `hot`, `liquid`, `pace`) or **20 shapes**:

- **Classic shapes**: `pie`, `sand`, `slider`, `race`, `lives`, `dots`, `chevrons`, `ruler`, `clock`, `led`, `blocks`, `twin`, `tiers`, `forecast`, `redline`, `fire`.
- **New in 2.0**:
  - **`spark`** (`▂▃▄▅···· 47%`): rolling burn-velocity sparkline from recent usage history.
  - **`vu`** (`▁▂▃▄···· 47%`): stepped audio VU meter climbing green → amber → red.
  - **`fuse`** (`━━━×────○ 47%`): burning fuse with live spark and reset point.
  - **`ascii`** (`[===>----] 47%`): 100% 7-bit ASCII bar that works in every font and SSH session.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/shapes-dark.png">
  <img src="images/shapes-light.png" alt="The 2.0 and signature battery shapes plus the three warning marks, each showing Memory 74%, Session 47% and Weekly 88% in red.">
</picture>

## Warning marks

Set with `marks=classic` (`!` / `!!`), `marks=faces` (`(^_^)` / `(-_-;)` / `(@_@)`), `marks=shapes` (`○` / `◆` / `▲`), or `marks=spine` (`▊` / `▎`). Every layout supports all four.

## Standalone terminal forms

Use juice anywhere outside the chat prompt using your local cached readings (zero network calls, zero LLM tokens). After `/juice setup`, run the update-proof launcher (`node ~/.claude/juice.mjs ...` or `node ~/.gemini/antigravity-cli/juice.mjs ...`), or alias it to `juice` (see [Running `juice` from a terminal](commands.md#running-juice-from-a-terminal)):

```bash
juice status                       # visual battery dashboard (Claude Code)
juice status --all                 # Claude Code + Antigravity CLI side by side
juice status --watch 5 --all       # live auto-refreshing local dashboard (q / Ctrl+C to quit)
juice status --check               # exit code 0 ok / 1 warn / 2 crit (for scripts & hooks)
juice status --history             # include rolling burn timeline & rate analytics
juice history --all                # standalone burn curves, avg & peak %/hr (zero network calls)
juice profile save desk            # save current visual setup; switch later with `juice profile use desk`
juice status --tmux                # native tmux #[fg=...] status-right string
juice status --oneline --width 60  # Starship / Zsh / Bash / PowerShell prompt
juice status --json                # Waybar, SketchyBar, Polybar, scripts
juice looks --color                # all 18 looks in truecolor
juice preview --width 80 --color   # test your own look at any width
```

In `~/.tmux.conf`:

```tmux
set -g status-right-length 80
set -g status-right '#(node ~/.claude/juice.mjs status --tmux --width 60)'
# For Antigravity CLI:
# set -g status-right '#(node ~/.gemini/antigravity-cli/juice.mjs status --tmux --width 60)'
```

## How the numbers and colours are worked out

1. **Linear pace**: divides `% used` by `% of window elapsed` (after a 10% / max 3-hour grace window, or immediately once past the critical floor).
2. **Rolling burst pace (new in 2.0)**: keeps a tiny 12-point history buffer in `lastseen.json`. If recent usage over 10+ minutes jumps by 5%+ and projects hitting 100% before reset (with `used >= 20%`), juice warns early even if days of earlier idle time kept the linear average green.
3. **Alert sensitivity (`alerts=`)**:
   - `default`: Memory 70%/85%, Limit warn 85% projected / crit 90% used (or 50% used + running out).
   - `early`: Memory 55%/75%, Limit warn 75% projected / crit 80% used (or 40% used + running out) — handy for 1M contexts.
   - `late`: Memory 80%/92%, Limit warn 92% projected / crit 95% used (or 65% used + running out).

### What a narrow window drops

1. Badges, session duration, folder name, token count, git branch, reset times, effort word, cost.
2. Effort level and model name.
3. Spacing, battery size, amber run-out time, reset beside run-out, shorter wording.
4. Battery pictures (switches to compact words).
5. Fine batteries, then amber batteries.
6. Red battery words last—a red battery's name, percent and `!!` are always the last thing kept.

## By system

- **Claude Code folder**: `~/.claude` (or `CLAUDE_CONFIG_DIR`).
- **Antigravity CLI folder**: `~/.gemini/antigravity-cli` (or `AGY_CONFIG_DIR`); plugins live under `~/.gemini/config/plugins`, `~/.agents/plugins`, or `AGY_GLOBAL_CONFIG_DIR/plugins`.
- **Rounded ends**: automatic in VS Code, Kitty, WezTerm and Ghostty; `/juice use round ends` enables them anywhere with a Nerd/Powerline font.
- **Full colour**: automatic in modern terminals + Windows Terminal; over `ssh` or `tmux` use `/juice set truecolor=on`.
- **No colour (`NO_COLOR` / `TERM=dumb`)**: any non-empty `NO_COLOR` or `TERM=dumb` disables all ANSI colour codes and forces plain battery ends (even if `truecolor=on` or `ends=round` is set).
