# FAQ

[juice](../README.md) · [Guide](guide.md) · [Commands](commands.md) · [FAQ](faq.md) · [Badges](badges.md) · [Troubleshooting](troubleshooting.md) · [Privacy](privacy.md)

## Is juice official?

No. It is free, open source (MIT), and not made by Anthropic or Google.

## Which apps and plans work?

- **Claude Code** (terminal `claude`): Pro, Max, Gateway/Budget (shows `$used/$limit`), and API keys (shows cost).
- **Antigravity CLI** (terminal `agy`): tracks Gemini and third-party (3P) 5-hour and weekly quota pools separately; shows cost on PAYG/API tiers.
- **Standalone terminal tools**: `juice status` (`--oneline`, `--tmux`, `--json`) works anywhere in your shell, tmux, Starship, Waybar, or SketchyBar using your local cached readings.

## Does juice work in the Claude Desktop App or Antigravity Desktop App?

Not as a live status bar under the chat input. Neither desktop app exposes a custom `statusLine` hook (nor does the VS Code chat panel). In the Antigravity Desktop App, `/juice` slash commands still work in chat to configure or inspect your CLI status line, and running `agy` inside the Desktop App's integrated terminal shows juice normally.

## Does juice use my limits?

The status line itself is a local Node script and uses zero LLM tokens. Running standalone `juice` commands in your terminal (`juice status`, `juice looks --color`, `juice set ...`) also uses zero tokens. A `/juice` chat command is one short turn. On Claude Code, the optional Fable battery makes one lightweight usage lookup about every 5 minutes.

## Does it read my prompts or code?

No. juice reads only the status-line JSON your host hands it (model, folder, limits, context, cost) and—only if you turn on `branch`—the single line inside `.git/HEAD`. It never reads your prompts, replies or source files. See [Privacy](privacy.md).

## Does it slow my CLI down?

No. juice has zero external dependencies and adds about 60 ms to Node startup (tracked against a <= 75 ms budget with `node scripts/bench.js`, reported in CI). Built-in git branch reads `.git/HEAD` directly in under 0.3 ms without spawning `git`.

## Why does it warn me when my overall percentage looks low?

juice watches both your **even pace** across the window and **rolling burn bursts** (short-term spikes over 10+ minutes). If you were idle for days and suddenly burn quota fast enough to hit empty before the reset, juice warns you early. You can tune sensitivity with `/juice set alerts=early` or `/juice set alerts=late`.

## Why does it differ from `/usage`?

Session, Weekly and Memory come from the host's own status-line payload, and juice refreshes once a minute on Claude Code (and on every redraw in `agy`). A gap of a few percent right after a reply is normal. If numbers stay far off for several minutes, run `/juice doctor` and [open an issue](https://github.com/zdraveski/claude-juice/issues/new?template=bug_report.yml).

## Which terminals work?

Any terminal on Windows, macOS or Linux. Rounded battery ends turn on automatically in VS Code, Kitty, WezTerm and Ghostty; elsewhere `/juice use round ends` turns them on. Inside `tmux`, pass `truecolor=on` if colours look muted, or put `juice status --tmux` in your tmux status bar. If your terminal font shows boxes for Unicode shapes, try `/juice set battery=ascii ends=plain`.

## Which Node version do I need?

Node 24 or newer (`node --version`).

## How do I update, reset or remove it?

- **Update (Claude Code)**: open `/plugin`, update juice, and restart Claude Code.
- **Update (Antigravity CLI)**: re-run `agy plugin import claude` (after updating juice in Claude Code), re-run `agy plugin install ./plugin` from a clone, or replace `~/.gemini/config/plugins/juice` with the updated contents of `plugin/` (not the repo root), then restart `agy`.
- **Reset look & visual settings**: `/juice reset` (keeps Fable and badges).
- **Remove**: run `/juice restore`, then uninstall in `/plugin` (Claude Code) or remove the Antigravity plugin via `agy plugin uninstall juice` / deleting `~/.gemini/config/plugins/juice`. See [Troubleshooting](troubleshooting.md#update-reset-undo-and-uninstall).
