# Troubleshooting

[juice](../README.md) · [Guide](guide.md) · [Commands](commands.md) · [FAQ](faq.md) · [Badges](badges.md) · [Troubleshooting](troubleshooting.md) · [Privacy](privacy.md)

Run `/juice doctor` (or `juice doctor --json` for structured output). It checks Node, your install, project overrides, settings, badges, Fable (on Claude Code), and the last error. Home paths are redacted to `~`, and badge commands are never printed.

When juice itself hits a problem, the status line prints `juice: /juice doctor` until the next clean run.

## Nothing shows, or the install fails

### Claude Code or Antigravity CLI doesn't know `/juice`

1. In Claude Code, run `/reload-plugins`, or restart `claude`.
2. In Antigravity CLI, check the plugin sits under `~/.gemini/config/plugins/juice` (or `~/.agents/plugins/juice`) and isn't disabled in `~/.gemini/config/config.json`, then restart `agy`.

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

- **Update**: update juice in `/plugin`, then restart Claude Code or `agy`.
- **Reset visual settings**: `/juice reset` (preserves Fable and badges).
- **Undo**: `/juice restore` puts your old status line back and deletes `juice-statusline.mjs`.
- **Full uninstall**: run `/juice restore`, uninstall the plugin, and optionally delete `juice.json`, `juice-backup*.json`, and `juice-cache` inside `~/.claude` (or `~/.gemini/antigravity-cli`).
