# Troubleshooting

[juice](../README.md) · [Guide](guide.md) · [Commands](commands.md) · [FAQ](faq.md) · [Badges](badges.md) · [Troubleshooting](troubleshooting.md) · [Privacy](privacy.md)

Run `/juice doctor` (or `juice doctor --json` for structured output). It checks Node, your install, project overrides, settings, badges, Fable (on Claude Code), and the last error. Home paths are redacted to `~`, and badge commands are never printed.

When juice itself hits a problem, the status line prints `juice: /juice doctor` until the next clean run.

## Nothing shows, or the install fails

### Claude Code or Antigravity CLI doesn't know `/juice`

1. In Claude Code, run `/reload-plugins`, or restart `claude`.
2. In Antigravity CLI, if you already installed juice in Claude Code you can run `agy plugin import claude`; otherwise make sure the contents of `plugin/` (not the repo root—`bin/juice.js` and `.antigravity-plugin/plugin.json` must sit directly inside the plugin folder) are installed at `~/.gemini/config/plugins/juice` (or `~/.agents/plugins/juice`, or via `agy plugin install ./plugin`) and that the plugin isn't disabled in `~/.gemini/config/config.json`, then restart `agy`.

### `juice: command not found` in a terminal

Plugin installs do not add `juice` to `PATH` automatically. After `/juice setup`, use the stable, update-proof CLI launcher:

- Claude Code: `node ~/.claude/juice.mjs status`
- Antigravity CLI: `node ~/.gemini/antigravity-cli/juice.mjs status`

You can alias or symlink that file once—see [Running `juice` from a terminal](commands.md#running-juice-from-a-terminal).

### The status line is empty

1. Run `/juice setup`. It repairs the launcher and flags project settings (`.claude/settings.json` or `.gemini/settings.json`) or `disableAllHooks` that override it.
2. Check `node --version` is 24 or newer.
3. Remember: juice draws in terminal CLIs (`claude` and `agy`), not in the Claude Desktop App, Antigravity Desktop App chat UI, or VS Code chat panel.

### Antigravity CLI shows "wrong app" or Claude settings

If you run both Claude Code and Antigravity on the same machine, `/juice doctor` flags if a launcher targets the wrong app. Run `/juice setup` inside the affected app (or `juice --host antigravity setup`).

### Numbers look wrong or differ from `/usage`

Session and Weekly come directly from the host's payload. On Antigravity CLI, Gemini and 3P (Claude/GPT/DeepSeek/etc.) quotas are tracked in separate pools—run `juice --host antigravity status` to inspect both pools side by side.

## The look is wrong

### Text is hard to read on a light background

Run `/juice my terminal is light` (`terminal=light`).

### Colours look muted over `ssh`, `sudo`, or `tmux`

`COLORTERM` often doesn't pass through `ssh`, `sudo` or default `tmux`. Run `/juice set truecolor=on` if your outer terminal supports 24-bit colour (undo with `truecolor=off`).

### No colours at all (`NO_COLOR` or `TERM=dumb`)

juice follows the [`NO_COLOR`](https://no-color.org/) convention: any non-empty `NO_COLOR` environment variable—or `TERM=dumb`—disables all ANSI colour codes and forces plain battery ends, overriding `truecolor=on` and `ends=round`. Unset `NO_COLOR` (or set a standard `TERM` such as `xterm-256color`) to restore colour.

### Boxes or question marks show up

- For rounded battery ends: run `/juice use plain ends`.
- For Unicode battery shapes on fonts without block/symbol glyphs: try `/juice set battery=ascii ends=plain`, or switch your terminal font to JetBrains Mono, Cascadia Mono, or Fira Code.

### The line wraps or cuts off in a split pane

Switch to the Two-row layout designed for 80–110 col panes: `/juice set look=split` (or `layout=stack`). On CJK terminals, set "ambiguous width" to narrow.

## The Fable battery (Claude Code only)

1. Turn it on with `/juice set fable=on`.
2. Run `/juice doctor` to see why the last check failed (expired login, 429 rate limit, proxy, or macOS Keychain denied).
3. Behind a company proxy, set `HTTPS_PROXY` (and `NODE_EXTRA_CA_CERTS` if TLS is inspected).

## Update, reset, undo and uninstall

- **Update (Claude Code)**: update juice in `/plugin`, then restart Claude Code.
- **Update (Antigravity CLI)**: re-run `agy plugin import claude` (after updating juice in Claude Code), re-run `agy plugin install ./plugin` from a clone, or replace `~/.gemini/config/plugins/juice` with the updated contents of `plugin/` (not the repo root), then restart `agy`.
- **Reset visual settings**: `/juice reset` (preserves Fable and badges).
- **Undo**: `/juice restore` puts your old status line back and deletes `juice-statusline.mjs` and `juice.mjs`.
- **Full uninstall (Claude Code)**: run `/juice restore`, uninstall juice in `/plugin`, and optionally delete `juice.json`, `juice-profiles.json`, `juice-backup*.json`, and `juice-cache` inside `~/.claude`.
- **Full uninstall (Antigravity CLI)**: run `/juice restore`, remove the plugin (`agy plugin uninstall juice` or delete `~/.gemini/config/plugins/juice` / `~/.agents/plugins/juice`), and optionally delete `juice.json`, `juice-profiles.json`, `juice-backup*.json`, and `juice-cache` inside `~/.gemini/antigravity-cli`.
