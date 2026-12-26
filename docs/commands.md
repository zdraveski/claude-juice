# Commands

[juice](../README.md) · [Guide](guide.md) · [Commands](commands.md) · [FAQ](faq.md) · [Badges](badges.md) · [Troubleshooting](troubleshooting.md) · [Privacy](privacy.md)

Type `/juice` in Claude Code or Antigravity CLI (`agy`), then a command or plain words. You can also run `juice` directly from your terminal using **zero LLM tokens** (see [Running `juice` from a terminal](#running-juice-from-a-terminal)). Use `--host antigravity` or `--host claude` when targeting a specific app from a standalone shell.

## Running `juice` from a terminal

After `/juice setup`, juice writes a stable, update-proof CLI launcher right beside its status-line launcher—it automatically follows plugin updates without breaking tmux or shell aliases:

- **Claude Code**: `node ~/.claude/juice.mjs status` (on macOS/Linux, `~/.claude/juice.mjs` is also directly executable)
- **Antigravity CLI**: `node ~/.gemini/antigravity-cli/juice.mjs status`

To use bare `juice` anywhere, add a one-time shell alias or symlink to that launcher (unlike `npm link` inside a versioned plugin cache folder, this survives every `/plugin` update):

- **Bash / Zsh**: `alias juice='node ~/.claude/juice.mjs'` (or `ln -s ~/.claude/juice.mjs ~/.local/bin/juice`)
- **PowerShell**: `function juice { node "$HOME\.claude\juice.mjs" @args }`

Before running `/juice setup`, you can still call the plugin directly with `node <plugin-folder>/bin/juice.js ...`.

## Commands

| Command | What it does | Example |
|:---|:---|:---|
| `/juice` | Shows what is set and offers a look, the customizer or setup. *(chat only)* | `/juice` |
| `/juice get` | Shows your current settings as JSON. | `/juice get` |
| `/juice looks` | Lists all 18 looks, numbered, with a preview of each. Add `--color` in a terminal for truecolor output. | `/juice looks` |
| `/juice look <number>` | Switches to that look. *(chat only; in a terminal use `juice set look=<id>`, e.g. `juice set look=split`)* | `/juice look 16` |
| `/juice preview` | Renders your current settings (`--width N`, `--state quiet\|busy\|trouble`, `--plan pro\|max\|gateway\|payg`, `--look <id>`, `--color`, `--plain`, `--details`). | `juice preview --width 80 --color --details` |
| `/juice status` | Local usage & pace dashboard with visual batteries (`--all`, `--watch [N]`, `--check`, `--history`, `--notify[=bell\|os]`, `--oneline`, `--tmux`, `--json`, `--width N`, `--color`). | `juice status --all --history` |
| `/juice history` | Burn timeline & usage analytics from local rolling history (`--all`, `--json`, `--color`, zero network calls). | `juice history --all` |
| `/juice profile` | Save, list, switch, or delete named visual setups (`save <name>`, `use <name>`, `list [--json]`, `delete <name> [--yes]`). Keeps Fable, alerts, and badges. | `juice profile save laptop` |
| `/juice notify test` | Sends one sample terminal bell or desktop toast (`bell` or `os`, or your current `notify` setting) to verify alerts work. | `juice notify test os` |
| `/juice set key=value` | Changes one or more settings (see the table below). | `/juice set layout=stack clock=24h` |
| `/juice customize` | Opens the live customizer with your current settings (and host). | `/juice customize` |
| `/juice reset` | Resets visual settings to defaults (keeps Fable and badges; asks first; pass `--yes` in a standalone terminal). | `juice reset --yes` |
| `/juice export` | Prints a shareable customizer link (`--json` for clean JSON; never includes Fable or badges). | `/juice export` |
| `/juice import <link\|json>` | Safely imports visual settings from a link or JSON (never enables Fable or imports badges; asks first; pass `--yes` in a standalone terminal). | `juice import 'https://...#c=...' --yes` |
| `/juice setup` | Makes juice your status line. Saves a copy of your current one first (pass `--yes` if replacing a modified line). | `/juice setup` |
| `/juice restore` | Puts your old status line back. | `/juice restore` |
| `/juice doctor` | Checks Node, your install, settings, badges and last error (`--json` for structured output). | `/juice doctor` |
| `/juice badges list` | Lists your badges. `--show` prints full commands. | `/juice badges list` |
| `/juice badges add` | Adds or updates a badge. Supports `--env`, `--interval`, `--position`, `--label`, `--shell` (asks first; pass `--yes` at the end in a standalone terminal). | `juice badges add 'git status -s' --interval 15 --position right --yes` |
| `/juice badges remove <number>` | Removes a badge (asks first; pass `--yes` in a standalone terminal). | `juice badges remove 1 --yes` |

In plain words, the same things work in chat: `/juice use the split pane look`, `/juice use 24-hour time`, `/juice warn me earlier`, `/juice my terminal is light`. In a standalone terminal, mutating commands (`profile delete`, `reset`, `import`, `badges add`, `badges remove`) preview the change and exit with code `2` unless you pass `--yes`. Badges are covered in [Badges](badges.md).

## Settings

Each row is one `key=value` for `/juice set`. The default is first.

| Key | Values | Example |
|:---|:---|:---|
| `layout` | `bar` (default), `segments`, `focus`, `panel`, `pills`, `tank`, `stack` | `/juice set layout=stack` |
| `show` | Comma list, in order, from `model`, `effort`, `folder`, `branch`, `memory`, `tokens`, `session`, `fable`, `week`, `budget`, `duration` | `/juice set show=model,folder,branch,memory,tokens,session,week` |
| `order` | `yours` (default), `urgent`, `fullest` | `/juice set order=urgent` |
| `cost` | `auto` (default), `on`, `off` | `/juice set cost=off` |
| `look` | ([pictures and notes](guide.md#ready-made-looks)) `juice`, `basics`, `spotlight`, `everything`, `retro`, `quiet`, `nightowl`, `easy`, `colorblind`, `anywhere`, `costwatch`, `fablefirst`, `capsule`, `roadtrip`, `sand`, `split`, `dev`, `pulse` | `/juice set look=dev` |
| `colors` | ([colour sets](guide.md#colour-sets)) `claude` (default), `frost`, `calm`, `safe`, `bold`, `ocean`, `midnight`, `vampire`, `candy`, `forest`, `sunset`, `solar`, `rose`, `terminal`, or your own | `/juice set colors=ocean` |
| `ends` | `auto` (default), `round`, `plain` | `/juice set ends=plain` |
| `battery` | `glossy` (default), `classic`, `outline`, `hot`, `liquid`, `pace`, `pie`, `sand`, `slider`, `race`, `lives`, `dots`, `chevrons`, `ruler`, `clock`, `led`, `blocks`, `twin`, `tiers`, `forecast`, `redline`, `fire`, `spark`, `vu`, `fuse`, `ascii` | `/juice set battery=spark` |
| `marks` | `classic` (default), `faces`, `shapes`, `spine` | `/juice set marks=faces` |
| `terminal` | `auto` (default), `dark`, `light` | `/juice set terminal=light` |
| `truecolor` | `auto` (default), `on`, `off` | `/juice set truecolor=on` |
| `refills` | `always` (default), `warnings` (reset times only when something needs you) | `/juice set refills=warnings` |
| `clock` | `auto` (default, 12-hour), `12h`, `24h` | `/juice set clock=24h` |
| `resets` | `auto` (default, smart), `countdown`, `clock` | `/juice set resets=countdown` |
| `alerts` | `default` (default, balanced), `early`, `late` | `/juice set alerts=early` |
| `notify` | `off` (default), `bell` (terminal bell), `os` (desktop toast, fires once per escalation) | `/juice set notify=os` |
| `motion` | `off` (default), `on` (Claude Code only; stays still on Antigravity) | `/juice set motion=on` |
| `fable` | `auto` (default), `on`, `off` (Claude Code only) | `/juice set fable=on` |

Notes:

- `look` sets `layout`, `show`, `order`, `colors`, `cost`, `refills` and `ends` in one go. `look=sand` also sets `battery=sand` and `look=pulse` sets `battery=spark`; picking any other look puts those back to `glossy`. Put other keys after `look=`.
- `layout` names: `stack` is Two-row, `pills` is Capsules, `tank` is Fuel tank, `focus` is Tightest first, `segments` is Classic segments.
- Battery skins and shapes draw in `bar`, `focus` and `stack`.
- `folder`, `branch`, `tokens` and `duration` are opt-in (not in the default `juice` look) and spawn zero subprocesses.
- `fable=on` reads your Claude login (Claude Code only) and `notify=os` triggers local OS notifications. See [Privacy](privacy.md). Only you can turn either on with `/juice set`; share links, profiles, and `/juice import` never do.
- **Shell quoting (especially on Windows)**:
  - **PowerShell & Bash (`#` trap)**: always wrap values containing `#`—such as custom colours (`'colors=dark:#...'`) and `#c=...` import URLs—in single quotes so the shell does not treat `#` as a comment.
  - **Windows `cmd.exe`**: wrap arguments in double quotes (`"..."`) because `cmd.exe` does not strip single quotes.
  - **Windows PowerShell 5.1 (`powershell.exe`)**: when passing double quotes inside single quotes (for example raw JSON to `juice import` or a badge command), write each `"` as `\"` because PowerShell 5.1 strips bare double quotes before calling Node. PowerShell 7 (`pwsh`) keeps them as-is.
