# When the iphone-pilot tools are missing

The tools in SKILL.md (`doctor`, `snapshot`, `tap` and the rest) come from the iphone-pilot MCP
server. The same commands exist as the `iphone-pilot` CLI, which prints the same JSON. So there are
three cases, and the first one that applies decides what you do:

1. **The MCP tools are in your session.** You do not need this file.
2. **The CLI is installed.** `command -v iphone-pilot` finds it, or `~/.iphone-pilot/src/cli.ts`
   exists (then the command is `bun ~/.iphone-pilot/src/cli.ts`). Drive the phone through the shell
   with the table below. Everything else in SKILL.md applies unchanged.
3. **Neither is there.** Install it (next section).

## Installing

iphone-pilot runs only on **macOS 15 or later**, on a Mac that runs iPhone Mirroring. On any other
machine, stop and tell the user. Nothing here can work around that.

Ask the user before installing, and say what it does: the bundled script clones
github.com/cuongtranba/iphone-pilot into `~/.iphone-pilot` (or `$IPHONE_PILOT_HOME`), runs
`bun install`, builds the Swift helper and links the `iphone-pilot` command into `~/.bun/bin`.
Once they agree, run it from this skill's folder:

```sh
bash <this skill's folder>/scripts/setup.sh
```

Use `bash`, because an installer may not have kept the file executable. The script is safe to run
again: it updates the checkout and rebuilds. That is also the fix for `helper_missing` and
`helper_outdated`.

- **It stops with "Install these first"** (Bun, or the Xcode Command Line Tools): give the user
  those lines word for word. They involve an installer or a system dialog, so do not run them on
  your own. Rerun the script once the user is done.
- **It succeeds:** it prints the CLI command and the MCP registration line. Go on with the CLI right
  away. Offer the user the MCP line (`claude mcp add --scope user iphone-pilot -- …`) as an option.
  It changes their Claude Code configuration, so run it only if they say yes. The tools appear only in
  a new session, so keep using the CLI for this one.
- **macOS permissions** (ocr mode) can only be granted by the user: Accessibility and Screen & System
  Audio Recording for the app that runs you, followed by a restart of that app. iph mode needs the
  external `iph` tool and a USB-paired phone in Developer Mode. You do not need to explain either up
  front: `doctor` lists each failing check with the exact `user_action`.

Then start as SKILL.md says, with one `doctor`.

## The tools as CLI commands

Global flags go **before** the command: `iphone-pilot --mode auto|ocr|iph <command>` (default
`auto`). Quote text for the shell.

| Tool call | CLI |
|---|---|
| `doctor` | `iphone-pilot doctor` |
| `snapshot` | `iphone-pilot snapshot` |
| `find {text}` | `iphone-pilot find "Wi-Fi"` |
| `tap {ref}` | `iphone-pilot tap e12` |
| `tap {text}` | `iphone-pilot tap "General"` |
| `tap {x, y}` | `iphone-pilot tap 120,340` (no space after the comma) |
| `type {text, submit}` | `iphone-pilot type "hello there"`, plus `--submit` to press Return |
| `key {name}` | `iphone-pilot key return` |
| `swipe {direction}` | `iphone-pilot swipe left` |
| `scroll {direction}` | `iphone-pilot scroll down` |
| `home` | `iphone-pilot home` |
| `screenshot {path}` | `iphone-pilot screenshot /tmp/shot.png` (without a path it saves to a temporary file) |
| `read-image {path, languages}` | `iphone-pilot read-image photo.jpg --langs vi,en` |

The CLI takes `read-image` only from a file. To read base64 data, write it to a temporary file first.

Each command prints one JSON object on stdout, the same object the tool returns. The exit code
repeats the outcome: `0` done, `1` not_sent (also a failed `doctor` or `read-image`), `2`
unknown, and `64` a usage mistake. A non-zero exit is an outcome to read, not a crash to retry: an
exit of `2` is the `unknown` that must never be resent. Refs carry over between commands, because
the latest read is saved in `~/Library/Caches/iphone-pilot/`.
