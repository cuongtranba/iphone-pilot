# iphone-pilot

Drive a real iPhone from a Mac by **text, not screenshots**.

An agent asks for the screen and gets a few kilobytes of JSON: what is written where, each item
with a ref it can tap. On the Home Screen that is about 4 KB against a 228 KB PNG (56x smaller), and
no guessing of coordinates from a picture.

```console
$ iphone-pilot snapshot
{"mode":"ocr","screen":{"w":310,"h":674},"elements":[
  {"ref":"e15","role":"app_icon","label":"FaceTime","frame":{"x":23.3,"y":223.5,"w":50.6,"h":49.2},"source":"ocr"},
  {"ref":"e33","role":"app_icon","label":"Settings","frame":{"x":164.6,"y":454.2,"w":52.5,"h":52.3},"source":"ocr"},
  …]}
$ iphone-pilot tap Settings
{"ok":true,"outcome":"done","screen_changed":true,"restored_front_app":"Dia"}
```

The same commands and the same element model work in two modes:

| | **ocr** | **iph** |
|---|---|---|
| Reads | Apple Vision text recognition on the macOS **iPhone Mirroring** window | The real iOS accessibility tree through [`iphone-cli`](https://github.com/cuongtranba/iphone-cli) (`iph`) |
| Phone setup | None (iPhone Mirroring set up once) | USB pairing (Trust), Developer Mode, **iOS 27 or later** |
| Sees | Text on screen, app icons on the Home Screen | Every accessible element: buttons, switches, fields, icon-only controls |
| Phone state | **Locked** (Mirroring ends when the phone is unlocked) | **Unlocked** |
| Input | Mouse, wheel and paste into the mirror window | Apple's input service on the phone |

Because Mirroring needs the phone locked and `iph` needs it unlocked, only one mode works at a time.
`--mode auto` (the default) picks one for you; see [How `auto` picks a mode](#how-auto-picks-a-mode).

It ships as a CLI and as an MCP server.

## Which mode to use

**ocr is faster, iph is more accurate.** These timings are from the same iPhone 16 Pro (iOS 27.2.1, USB):

| Speed | ocr | iph |
|---|---|---|
| `snapshot` of the Home Screen | **0.46 s** | 1.3–1.5 s |
| `tap` (MCP, including the check that the screen changed) | **2.0 s** | 3.6 s |
| Settings search: tap the field, type twice, Return | **16 s** | 31 s |

Most of iph's time is the phone itself: after each request it waits about 1.1 s before sending the
screen.

| Accuracy | ocr | iph |
|---|---|---|
| Source | Text recognised in a picture; small or decorated text can be misread (`Q Search`, a clock as `12:281`) | The phone's own accessibility tree; labels are exact |
| Icon-only controls (back, close ✕) | Not seen; use `screenshot` and `tap x,y` | Seen, with labels (a back button carries the previous page's title) |
| State of a switch, value of a field | Not available | `value` (`"1"` / `"0"`, field text) |
| Roles | `text`, `app_icon` | `button`, `switch`, `search_field`, `text_field`, `header`, … |
| Typing | Pasted through Universal Clipboard; about 1 paste in 10 needs a repair (adds ~2 s) | Pasted by `iph` on the phone; it checks the field afterwards |

Use **iph** when the phone can stay unlocked on USB and you need exact controls: icon-only buttons,
switch states, a lot of typing. Use **ocr** when you want speed, cannot set the phone up (no USB, no
Developer Mode, iOS older than 27), or the phone must stay locked; it is good for reading text and
opening apps.

## How `auto` picks a mode

`auto` decides on **every command**, in the CLI and in the MCP server alike, so it follows the phone
as it is locked and unlocked:

1. If iPhone Mirroring is showing the phone, it uses **ocr**. Mirroring only streams while the phone is
   locked, and iph cannot drive a locked phone.
2. Otherwise, if the `iph` command is installed and `iph devices` lists a phone with `ready: true`
   (paired and reachable over USB or Wi-Fi), it uses **iph**.
3. Otherwise it uses **ocr**.

The check costs about 25 ms (one window lookup, plus `iph devices` when the mirror is not streaming).
`iphone-pilot doctor` shows both modes' readiness in `modes.ocr` and `modes.iph`, and its `"mode"`
field is the same pick a command would make. Every result (`snapshot`, `find`) says which mode
produced it. When the mode changes, refs from the other mode's read are refused (`stale_ref`). To fix
the mode, pass it: `--mode iph` or `--mode ocr` (for MCP: `… src/cli.ts --mode iph mcp`).

## Install

Needs macOS 15 or later on a Mac that runs iPhone Mirroring, [Bun](https://bun.sh), and the Xcode
Command Line Tools (`xcode-select --install`, for `swiftc`; Xcode itself is not needed).

```sh
git clone https://github.com/cuongtranba/iphone-pilot
cd iphone-pilot
bun install
bun run build:helper      # builds bin/mirror-helper (Swift: capture, Vision OCR, input)
bun link                  # optional: puts `iphone-pilot` on your PATH
iphone-pilot doctor
```

An agent can do these steps for you. Install the [skill](#without-the-server-npx-skills) with
`npx skills add cuongtranba/iphone-pilot`, and it runs the same install (into `~/.iphone-pilot`)
once you agree.

### Permissions (ocr mode)

In **System Settings → Privacy & Security**, allow the app that runs `iphone-pilot` (your terminal,
or the agent host) under:

- **Accessibility**: to send clicks and keys and to press the Mirroring menu items.
- **Screen & System Audio Recording**: to capture the Mirroring window.

Restart that app after granting. `iphone-pilot doctor` says which one is missing.

### iph mode

```sh
curl -fsSL https://raw.githubusercontent.com/cuongtranba/iphone-cli/main/install.sh | sh   # checksum-verified
iph setup
```

This installs `iph` from [cuongtranba/iphone-cli](https://github.com/cuongtranba/iphone-cli), a fork of
[HyunSeob/iphone-cli](https://github.com/HyunSeob/iphone-cli) that carries fixes not yet released
there. Without them, reads time out on screens the phone takes long to describe (a live stream, a long
list), and the phone's accessibility service can stay down for minutes afterwards
([HyunSeob/iphone-cli#16](https://github.com/HyunSeob/iphone-cli/pull/16)).

Plug the phone in by USB, unlock it, tap **Trust**, then turn on **Settings → Privacy & Security →
Developer Mode** (the phone restarts). `iph doctor` installs the developer disk image and checks the
rest. Touch and typing need **iOS 27 or later**; `iphone-pilot doctor` lists each failing `iph` check
with the action to take.

## Commands

```text
iphone-pilot [--mode auto|ocr|iph] [--image file.png] <command>
  doctor                      readiness of both modes, with the exact fix for each failed check
  snapshot                    elements on screen as JSON, each with a ref
  find <text>                 elements whose label or value contains the text
  tap <ref|text|x,y>          tap by ref from the latest read, by text, or at a point
  type <text> [--submit]      type text into the focused field (Return after it with --submit)
  key <name>                  return, escape, tab, delete, up, down, left, right, space
  swipe <up|down|left|right>
  scroll <up|down>
  home                        go to the Home Screen
  screenshot [file.png]       PNG fallback for screens text cannot describe (default: a temporary file)
  read-image <file> [--langs vi,en]   text of an image file on this Mac (does not touch the phone)
  mcp                         stdio MCP server (same --mode rules as the CLI)
```

`--image capture.png` (ocr) reads a saved capture instead of the live window; input is then refused.

### Reading an image

`read-image` extracts the text of any image on this Mac (a photo, a screenshot, a scan) with Apple Vision.
It runs locally, does not touch the phone and needs neither Mirroring nor the permissions above. Give a
file path (CLI: `iphone-pilot read-image photo.jpg`), or in the MCP tool either `path` or base64 `data`
(a `data:image/...;base64,` prefix is accepted; the limit is 20 MB decoded). EXIF rotation is honoured.

The language is detected automatically. To pin it, pass `--langs vi,en` (MCP: `languages: ["vi","en"]`),
or set `IPHONE_PILOT_OCR_LANGUAGES=vi,en` as the default. Values are Vision language tags or prefixes
(`vi` matches `vi-VT`); an unknown one is refused with `unsupported_language` and the supported list.

```json
{"ok":true,"text":"Settings\nGeneral","lines":[{"text":"Settings","confidence":1,"frame":{"x":135.8,"y":95,"w":54.5,"h":16.1}}],
 "size":{"w":326,"h":720},"languages":["auto"],"ms":390}
```

`lines` are in reading order; `frame` is in pixels of the upright image, origin top-left. A failure is
`{"ok":false,"error":{"code","message","user_action?"}}` with code `bad_input`, `bad_image`,
`image_too_large`, `unsupported_language`, `helper_missing` or `helper_outdated` (rebuild with
`bun run build:helper` after updating), and the CLI exits 1.

### Elements

```ts
{ ref: "e12", role: "button" | "text" | "app_icon" | …, label: string, value?: string,
  frame: { x, y, w, h }, source: "ax" | "ocr" }
```

- `frame` and tap points are in the coordinate space of that mode's `snapshot().screen` (ocr: points
  of the phone picture inside the mirror window; iph: iOS points).
- A ref never names a different element. Every read (snapshot, find, or a tap by text, which reads
  the screen first) keeps the ref of an element that is still there: same label and role, in the same
  place. Any other element gets a new number, and numbers are never reused. So a ref from an earlier
  read either still means the same element, or it is missing from the latest read and is refused
  (`stale_ref`). Refs are therefore not always `e1..eN` in order.
- Refs belong to the latest read, in whatever mode made it. It is kept in
  `~/Library/Caches/iphone-pilot/last-read.json` (override the folder with `IPHONE_PILOT_STATE_DIR`),
  so refs survive between CLI calls.
- Before tapping a ref, the screen is read again. If that element is no longer where the read saw it,
  nothing is sent (`stale_ref`).
- `tap <text>` taps a single match. An exact label (ignoring case) wins over labels that only contain
  the text. No match is `not_found`, and several are `ambiguous` with the candidates. It never picks
  one for you.

### Outcomes

Every action returns `{ok, outcome, …}` with the same contract as `iph`:

| `outcome` | Meaning | Exit code |
|---|---|---|
| `done` | Ran to the end (taps add `screen_changed`) | 0 |
| `not_sent` | Nothing reached the phone. Safe to retry | 1 |
| `unknown` | Input may have reached the phone. **Do not resend**; read the screen | 2 |

`doctor` exits 1 when no mode is ready, and `read-image` exits 1 when it fails. A usage mistake (an
unknown command or mode, a missing argument) exits 64 with the usage text on stderr.

A refused action has `error: {code, message, user_action?}`.

## MCP

```sh
claude mcp add iphone-pilot -- bun /path/to/iphone-pilot/src/cli.ts --mode auto mcp
```

or in an MCP client config:

```json
{
  "mcpServers": {
    "iphone-pilot": {
      "command": "bun",
      "args": ["/path/to/iphone-pilot/src/cli.ts", "--mode", "auto", "mcp"]
    }
  }
}
```

Tools: `doctor`, `snapshot`, `find`, `tap` (`ref` | `text` | `x`,`y`), `type` (`text`, `submit`),
`key` (`name`), `swipe` (`direction`), `scroll` (`direction`), `home`, `screenshot` (`path`),
`read-image` (`path` or base64 `data`, optional `languages`). Each returns the same JSON as the CLI.

### Skill

The server also ships a skill, [`drive-iphone`](skills/drive-iphone/SKILL.md), through the MCP
[Skills extension](https://modelcontextprotocol.io/extensions/skills/overview). It is the playbook for
these tools: the read, act, read-again loop, when a retry is safe (`not_sent`) and when it is not
(`unknown`), how to resolve `ambiguous` and `stale_ref`, the locked-phone rule, and asking before
anything that cannot be undone. There is nothing extra to install. The host loads the skill from the
server only when a task needs it, and it updates with the server.

In Claude Code (v2.1.331 or later) it appears as `/iphone-pilot:drive-iphone` and in `/skills`. Hosts
that support skills over MCP need protocol revision 2026-07-28, which the server speaks. Hosts that
only speak the 2025 revisions still get every tool, but not the skill. The skill lives in
[`skills/`](skills/). Each folder in it with a `SKILL.md` is served, and the server refuses to start
if one is malformed.

To check what a host will see:

```sh
npx @modelcontextprotocol/inspector --cli bun /path/to/iphone-pilot/src/cli.ts --mode auto mcp \
  --method skills/list --verify
```

#### Without the server: `npx skills`

Agents that load skills from disk (Claude Code, Codex, Cursor and the other agents that
[skills](https://github.com/vercel-labs/skills) supports) can install the skill on its own:

```sh
npx skills add cuongtranba/iphone-pilot
```

This installs only the playbook, not the tools. When an agent has neither the MCP server nor the
`iphone-pilot` command, the skill has it drive the phone through the CLI, and has it ask you before it
runs the bundled [`scripts/setup.sh`](skills/drive-iphone/scripts/setup.sh). The script checks for
macOS, Bun and the Xcode Command Line Tools, clones this repository into `~/.iphone-pilot` (set
`IPHONE_PILOT_HOME` to change that), builds the helper and runs `bun link`. It then prints the
`claude mcp add` line, which the agent runs only if you agree. Running it again updates the checkout
and rebuilds.

If Claude Code also has the MCP server, it lists the skill twice, as `drive-iphone` and as
`/iphone-pilot:drive-iphone`. Both are the same file.

## Self-report

iphone-pilot can open GitHub issues about itself when it breaks, so a fault seen on an unattended run
reaches the tracker with what led up to it. Turn it on with `IPHONE_PILOT_SELF_REPORT=1` in the
environment of the CLI or MCP server, or `createPilot({ selfReport: true })` in code. It is off by
default because it posts under your GitHub account.

Every action (CLI, MCP or library) is appended to a journal, `history.jsonl` next to `last-read.json`
(the last 200 to 400 are kept): time, mode, action, kind of target (`ref`, `text` or `point`),
outcome, error code and duration. It never records labels, the text of a tap or find, or typed text.
With self-report on, two things file an issue:

- **a crash**: a command threw instead of returning an outcome. The issue has the error, its stack
  (paths from the package root, quoted values removed) and the recent actions.
- **stuck**: the same error code three times in a row. Codes that mean the caller asked for
  something not on screen (`not_found`, `ambiguous`, `stale_ref`, `unknown_key`) or that the user
  has to act (`iph_missing`, `helper_missing`, `helper_outdated`, the `mirror_*` codes,
  `capture_failed`, a doctor that is not ready) never count.

Issues are filed with [`gh`](https://cli.github.com) to `cuongtranba/iphone-pilot` (another repository
with `IPHONE_PILOT_REPORT_REPO=owner/name`) and labelled `self-report`. When an open `self-report`
issue already describes the same trouble, the new occurrence is added to it as a comment. Each trouble
is reported at most once every 6 hours (`reported.json` in the same folder). Reporting never changes
a command's result: if `gh` is missing, logged out or offline, the reason goes to stderr and the
command goes on. `fileIssue(draft)` is exported for tools built on iphone-pilot that file their own
reports the same way.

## How ocr mode stays safe

The previous approach (screenshots plus clicks) sent taps and typing into whatever window covered
the mirror. Here, before **any** input the helper:

1. refuses if Mirroring is not running, its window is minimized, or it is not showing the phone
   (after the phone is unlocked, the window shows Mirroring's own "iPhone in Use … Connect" screen);
2. brings iPhone Mirroring to the front and waits until it is frontmost **and** the topmost window at
   the exact target point is the mirror; if not (an always-on-top window covers it), it sends nothing
   and returns `not_sent` (`mirror_covered`);
3. sends the input, then gives the front back to the app that had it and puts the pointer back.

Text is never typed key by key: the phone reads key events through its own hardware-keyboard layout
(a Vietnamese Telex layout turned `wifi` into `ưifi`). It is pasted instead (any language, emoji), and
then looked for on screen. Universal Clipboard sometimes hands the phone its previous item (about one
paste in ten). When nothing was inserted, the paste is repeated. When something else was inserted, it
is undone with ⌘Z, and the paste is repeated only if the screen is back exactly as before. In every
other case the result is `unknown`, never a blind retype. Your clipboard is put back 8 seconds later,
or left alone if you copied something in between.

## Limits of ocr mode

- Only what is written is seen. Icon-only controls (a back chevron, a close ✕) have no text: use
  `screenshot` and `tap x,y`, or iph mode. Home Screen app names are matched to the icon above them and
  come back as `app_icon`, because the mirror takes a tap only on the icon.
- The mirror ignores mouse drags. `swipe` and `scroll` use wheel events (about 100 points per step),
  which scroll lists and turn Home Screen pages but cannot do edge gestures such as swipe-back.
- OCR can misread small or decorated text (`Q Search` for the search field, a clock read as `12:281`).
- `escape` on a hardware keyboard does not go back in iOS apps.

## iph mode, Auto-Lock and a locked phone

iph works only while the phone is unlocked. With Auto-Lock on, the phone locks itself after its
timeout (30 s to 5 min), often in the middle of an agent's work. This was measured with the phone
locked and face down (so Face ID could not unlock it):

| Command on a locked phone | What happens |
|---|---|
| `snapshot` | Returns the **Lock Screen** (date, time, notifications, Flashlight, Camera), not the app that was open |
| `tap <text>` / `tap <ref>` for something in the app | Refused, `not_sent` (`not_found` / `stale_ref`); nothing is sent |
| `tap x,y`, `swipe`, `scroll`, `key`, `home` | **Sent**: iph does not refuse input on a locked phone. It lands on the Lock Screen and wakes the phone; if someone is facing the phone, Face ID may unlock it. A tap on a Lock Screen control (Flashlight, Camera, a notification) triggers it |
| `doctor` | `screen_unlocked` fails with "Unlock the phone." |

Nothing is lost when the phone locks: pairing, Developer Mode and the developer disk image stay. After
it is unlocked, commands work again.

Recommendations for agent sessions:

1. Before a session, set **Settings → Display & Brightness → Auto-Lock → Never**; set it back afterwards.
2. Start with `iphone-pilot doctor` and continue only when `modes.iph.ready` is `true`.
3. Prefer taps by text or ref over `tap x,y`: they read the screen first, so a Lock Screen makes them
   fail safely instead of pressing something.
4. If a snapshot unexpectedly shows the Lock Screen, stop and ask a person to unlock the phone. Do not
   tap your way through it.
5. Notification banners are not in the app's tree and take taps near the top of the screen. For long
   unattended runs, `iph dnd on` (and `iph dnd off` afterwards) keeps most of them away.

Unlocking the phone also ends iPhone Mirroring ("iPhone in Use"), so ocr stops working (with
`--mode ocr`, its commands are refused with `mirror_disconnected`). Locking it again and clicking
**Connect** in the Mirroring window brings ocr back. With `--mode auto`, the next command simply
uses whichever mode the phone allows.

`iphone-pilot doctor` leaves the phone where it was. To check the unlock and the accessibility tree,
iph's doctor brings Settings to the front. So `iphone-pilot doctor` notes the app in front first, runs
`iph doctor --no-touch-test`, and then reopens that app (iOS resumes it where it was), or goes to the
Home Screen when no app was in front. Its `screen restored` check says which. The touch self-test is
skipped because it scrolls Settings. Run `iph doctor` yourself to test touch.

Other notes:

- Icon-only controls have labels in iph (a back button is labelled with the previous page's title).
- `iph doctor` run by hand includes a touch self-test that scrolls Settings. It can fail when Settings
  is on a short page (for example Auto-Lock). Go back to the Settings root and run it again.

## Probe results

`bun run probe -- --mode ocr|iph` runs a live matrix on the phone (Settings and the Home Screen only)
and records it in [docs/probe-results.md](docs/probe-results.md). On an iPhone 16 Pro with iOS 27.2.1, all
16 ocr cases and all 13 iph cases pass, including the refusals: covered, minimized, disconnected or
closed mirror, stale refs, missing text, `iph` not installed, and a locked phone.

| Home Screen snapshot | elements | read time | JSON | PNG screenshot |
|---|---|---|---|---|
| ocr | 39 | 0.46 s | 4.2 KB | 746 KB (2x display) |
| iph | 23 | 1.5 s | 2.8 KB | 5.1 MB |

## Development

```sh
bun test                 # behaviour through the public API: real Swift helper on PNG fixtures, a fake iph and gh on PATH
bunx tsc --noEmit
bun run build:helper
bun run probe -- --mode ocr
```

`MIRROR_HELPER_PASTE_BEFORE_MS`, `MIRROR_HELPER_PASTE_MS` and `MIRROR_HELPER_RESTORE_MS` tune the paste
timings; `MIRROR_HELPER_UPSCALE` the OCR upscaling (2 by default); `IPHONE_PILOT_HELPER` points at another
helper binary.

## Credits

- [`iphone-cli`](https://github.com/HyunSeob/iphone-cli) (MIT) does the iph mode, installed from the
  [cuongtranba/iphone-cli](https://github.com/cuongtranba/iphone-cli) fork; this project only calls it.
- The iPhone Mirroring pitfalls documented by [mirroir-mcp](https://github.com/jfarcand/mirroir-mcp)
  (Apache-2.0) saved time; no code was taken from it.

## License

MIT
