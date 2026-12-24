# juice

A status line for Claude Code and Antigravity CLI (`agy`) that shows how much of each plan limit is used, as batteries.

## Language

**Fetched reading**:
The usage juice asks Anthropic for itself (Claude Code only), in the background, with the user's Claude login: the Fable/scoped weekly limit, plus Session and Weekly to keep idle windows current. Opposite of what Claude Code sends the status line on its own.
_Avoid_: fable cache, Fable reading (it holds more than Fable)

**Last seen**:
What juice remembers between redraws from what the host sent: the saved readings, each chat's last-sent readings, rolling recent history (for burst warnings and the `spark` shape), and when the person was last seen as a subscriber. Kept in `lastseen.json`; only `lastseen.js` knows the file's layout.
_Avoid_: lastSeen record

**Saved reading**:
The best Session or Weekly number any chat has sent, kept in Last seen until its window ends. A chat that only redraws its old numbers never replaces it.

**Refresher**:
A background juice process a draw starts, so the draw never waits: one asks Anthropic for the Fetched reading, one runs badge commands. A lock stops a second one starting while it runs.

**Install**:
How juice is wired into Claude Code or Antigravity CLI on this computer: whose status line is set, the launcher it runs, and the version that launcher starts. `/juice setup` is the action that changes it.
_Avoid_: setup state, hookup

**Skin**:
A battery casing style: `glossy`, `classic`, `outline`, `hot`, `liquid`, `pace`. The `battery=` values that are not in `FORM_IDS`.
_Avoid_: style (it covers shapes too)

**Shape**:
A battery drawn as a form instead of a casing, such as `pie`, `clock`, `spark`, `vu`, `fuse`, or `ascii`. The `battery=` values in `FORM_IDS`, which Status bar, Tightest first and Two-row draw.

**Marks**:
How a battery says it needs you, beside its number: `!` and `!!`, a face, a shape, or a coloured edge. Set with `marks=`; every layout draws them.

**Yours row**:
The customizer's row for settings that came in through a link (`#c=`), shown first and chosen, named "Your status line now".
