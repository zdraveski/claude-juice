# Badges

[juice](../README.md) · [Guide](guide.md) · [Commands](commands.md) · [FAQ](faq.md) · [Badges](badges.md) · [Troubleshooting](troubleshooting.md) · [Privacy](privacy.md)

> **Tip**: If you only want your current git branch or project folder, you don't need a badge anymore—use the built-in zero-spawn `branch` and `folder` items (`/juice set look=dev` or add `folder,branch` to `show`).

A badge shows the output of a custom shell command at the start (or end) of the status line. For example:

```
/juice badges add 'node -p "process.version"'
```

juice shows you the command first, then adds it. Badges are optional and refresh every 30 seconds by default.

## Add, list and remove

- Add or update one with `/juice badges add` (re-adding the same command replaces its `--env` list and v2 options in place, so repeat any existing `--env` or options you want to keep).
- See yours, numbered, with `/juice badges list`. It shows the first word of each command plus any options (`[15s, right, label:env, shell:pwsh]`). `/juice badges list --show` shows the whole command and asks first.
- Remove the first one with `/juice badges remove 1`. It asks first.
- **From a standalone terminal (`--yes`)**: running `juice badges add` or `juice badges remove` directly without `--yes` previews what will run (or be removed) and exits with code `2`. Re-run with `--yes` at the end to confirm and apply.

Don't put passwords or API keys in a badge command. juice runs it as typed, and the chat can see it.

## Options (Badges v2)

Pass any of these trailing flags after the quoted command (and before `--yes`):

| Flag | Values | What it does |
|:---|:---|:---|
| `--env NAME,NAME` | Comma-separated variable names | Lets only this badge see those extra environment variables |
| `--interval N` | `5` to `300` seconds (default `30`) | Custom refresh cadence for this badge |
| `--position` | `left` (default) or `right` | Places the badge at the start or end of the line |
| `--label TEXT` | Up to 16 characters | Short prefix printed before the command's output |
| `--shell` | `auto` (default), `cmd`, `pwsh`, `bash` | Picks which shell runs the command (handy on Windows to use PowerShell 7 or Git Bash instead of `cmd.exe`) |

Example:

```
/juice badges add 'git rev-list --count @{u}..HEAD' --interval 15 --position right --label ahead --shell bash
```

## Limits

- Only the first line of the output shows, up to 40 characters.
- A command that takes longer than 2 seconds is stopped. It keeps its last text briefly.
- The command receives the host's status-line JSON on stdin (folder, chat, cost).
- A badge runs in the current project folder (`workspace.current_dir` or `cwd`).
- Badges are the first thing a narrow window hides.

## Environment variables

A badge command sees only basic environment variables (`PATH`, home/temp folders, locale, `CLAUDE_CONFIG_DIR`, `AGY_CONFIG_DIR`, `JUICE_HOST`, certificate paths). Keys and tokens (`ANTHROPIC_API_KEY`, `GITHUB_TOKEN`) and proxy URLs (`HTTPS_PROXY`) stay out unless you name them with `--env`.

## On Windows

By default (`--shell auto`), badge commands run in `cmd.exe`, where UNC paths (`\\wsl.localhost\...`) aren't supported. Pass `--shell bash` (Git Bash) or `--shell pwsh` (PowerShell 7) when you want POSIX or PowerShell syntax. Windows never searches the project folder for executables (`NoDefaultCurrentDirectoryInExePath=1`), so a planted `git.bat` in a cloned repo cannot hijack `git`.

**Shell quoting on Windows**:
- In **`cmd.exe`**, wrap the badge command in double quotes (`"..."`) because `cmd.exe` passes single quotes literally.
- In **Windows PowerShell 5.1 (`powershell.exe`)**, escape any `"` inside `'...'` as `\"` (PowerShell 5.1 strips bare double quotes before handing arguments to Node; PowerShell 7 `pwsh` keeps them as-is).
- In **PowerShell** (and Bash), always single-quote arguments containing `#` (including custom `#rrggbb` colours or `#c=...` import links) so `#` is not treated as a comment.

## Badges only run where you added them

Badges are signed with an HMAC secret in your local `juice-cache` (including any non-default `--shell` choice, so tampering with `juice.json` cannot change how an approved command is parsed). If you copy `juice.json` to another computer, approve each badge again with `/juice badges add`.

Questions? See the [FAQ](faq.md) or [Privacy](privacy.md).
