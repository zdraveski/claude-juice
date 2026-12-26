# Privacy

[juice](../README.md) · [Guide](guide.md) · [Commands](commands.md) · [FAQ](faq.md) · [Badges](badges.md) · [Troubleshooting](troubleshooting.md) · [Privacy](privacy.md)

- **Zero telemetry, zero analytics**: juice never phones home.
- **Self-hosted customizer**: the web customizer makes **zero external requests**—all fonts (`Syne`, `Instrument Sans`, `JetBrains Mono`, `Fira Code`, `IBM Plex Mono`) are self-hosted locally in `web/fonts/`, and settings stay in your browser (`localStorage` / `sessionStorage`).
- **Claude login token (Claude Code only, opt-in)**: read only when the Fable battery is turned on (`fable=on`), sent only to `api.anthropic.com/api/oauth/usage`, never stored or logged. On Antigravity CLI, juice never reads credentials or makes any network requests.
- **Built-in `branch` item**: reads only the first line of `.git/HEAD` (rejecting UNC paths, symlinks/oversized files > 4 KB) and never executes `git` or repo hooks.

## Files juice keeps

All files live inside your Claude folder (`~/.claude` / `CLAUDE_CONFIG_DIR`) or Antigravity folder (`~/.gemini/antigravity-cli` / `AGY_CONFIG_DIR`):

| File | What is in it |
|---|---|
| `juice.json` | Your settings and approved badge entries |
| `juice-profiles.json` | Named visual profiles (visual settings only; never Fable, alerts, or badges) |
| `juice-backup.json` | Copy of your previous `statusLine` |
| `juice-statusline.mjs` | Standalone status-line launcher copied by `/juice setup` |
| `juice.mjs` | Standalone CLI launcher copied by `/juice setup` (survives plugin updates) |
| `juice-cache/` | Cached usage readings, rolling 12-point history (`lastseen.json`, `fable.json`), edge-alert state (`alerts.json`), badge outputs, local HMAC `badge-secret`, and redacted `last-error.json` |

## Badges & Imports

- Badges run only commands you approved on this computer via `/juice badges add` (HMAC-signed with a local secret, including any non-default `--shell` choice). They receive a stripped environment without API keys or proxy credentials unless explicitly named via `--env`.
- Share links (`#c=...`), `/juice export`, and `/juice import` **never** include badges and **never** turn on `fable=on`.

## Check it yourself

- Token read & usage fetch: [plugin/src/fable.js](../plugin/src/fable.js)
- Pure-FS git branch reader: [plugin/src/git.js](../plugin/src/git.js)
- Badge execution & HMAC approval: [plugin/src/badges.js](../plugin/src/badges.js)
- Home path redaction: [plugin/src/paths.js](../plugin/src/paths.js)
