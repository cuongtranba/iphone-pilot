#!/usr/bin/env bash
# Installs the iphone-pilot CLI and MCP server that the drive-iphone skill drives.
# Re-running it updates the checkout (fast-forward only) and rebuilds, so it also repairs
# a helper_missing or helper_outdated error.
#
#   IPHONE_PILOT_HOME  where to keep the checkout (default: ~/.iphone-pilot)
#   IPHONE_PILOT_REPO  what to clone (default: the GitHub repository)
#
# It never asks for a password and changes nothing outside IPHONE_PILOT_HOME, except for
# the `iphone-pilot` command that `bun link` puts in ~/.bun/bin. It does not register the
# MCP server; it prints the command for that.
set -euo pipefail

repo="${IPHONE_PILOT_REPO:-https://github.com/cuongtranba/iphone-pilot}"
dir="${IPHONE_PILOT_HOME:-$HOME/.iphone-pilot}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "iphone-pilot runs only on macOS 15 or later, on a Mac with iPhone Mirroring. This machine runs $(uname -s)." >&2
  exit 1
fi

# The prerequisites need the user (an installer or a system dialog), so list them all and stop.
missing=""
# /usr/bin/git and /usr/bin/swiftc exist even without the Command Line Tools (they only open
# the install dialog), so ask xcode-select instead of looking on PATH.
xcode-select -p >/dev/null 2>&1 || missing="$missing
- Xcode Command Line Tools (git, swiftc): run \`xcode-select --install\` and accept the dialog. Xcode itself is not needed."
command -v bun >/dev/null 2>&1 || missing="$missing
- bun: install it from https://bun.sh (\`curl -fsSL https://bun.sh/install | bash\`), then open a new terminal."
if [ -n "$missing" ]; then
  echo "Install these first, then run this script again:$missing" >&2
  exit 1
fi

if [ -d "$dir/.git" ]; then
  echo "Updating $dir"
  git -C "$dir" pull --ff-only
elif [ -e "$dir" ]; then
  echo "$dir exists but is not a git checkout. Move it away, or set IPHONE_PILOT_HOME to another folder." >&2
  exit 1
else
  echo "Cloning $repo into $dir"
  git clone --depth 1 "$repo" "$dir"
fi

cd "$dir"
bun install --frozen-lockfile
bun run build:helper
bun link

if command -v iphone-pilot >/dev/null 2>&1; then
  cli="iphone-pilot"
else
  cli="bun $dir/src/cli.ts"
  echo
  echo "Note: \`iphone-pilot\` is not on PATH yet (bun links it into ~/.bun/bin). Until it is, run: $cli"
fi

cat <<EOF

iphone-pilot is installed in $dir.

CLI:  $cli <command>     (for example: $cli doctor)
MCP, Claude Code:
      claude mcp add --scope user iphone-pilot -- bun $dir/src/cli.ts --mode auto mcp
MCP, other hosts:
      {"command": "bun", "args": ["$dir/src/cli.ts", "--mode", "auto", "mcp"]}

Next:
- ocr mode: in System Settings > Privacy & Security, allow the app that runs the agent (the
  terminal or the agent's app) under Accessibility and under Screen & System Audio Recording,
  then restart that app.
- Run \`$cli doctor\`. It lists every check that still fails, with the exact fix.
EOF
