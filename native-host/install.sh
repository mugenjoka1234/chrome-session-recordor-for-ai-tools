#!/bin/bash
# Registers the Session Recorder native messaging host with Chrome on macOS.
# Run once after cloning, and again after reinstalling the extension.
#
# The host is installed into ~/Library/Application Support/session-recorder/native-host/
# rather than being run from the repo directory. macOS TCC blocks Chrome from
# spawning executables under ~/Documents, ~/Desktop, ~/Downloads, etc. — the
# connection appears to succeed but the process exits before the script runs.
# Application Support is not TCC-protected, so launches always work there.

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MANIFEST_SRC="$SCRIPT_DIR/io.github.mugenjoka1234.session_recorder.json"
MANIFEST_DEST_DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
MANIFEST_DEST="$MANIFEST_DEST_DIR/io.github.mugenjoka1234.session_recorder.json"

# Install location outside any TCC-protected directory
INSTALL_DIR="$HOME/Library/Application Support/session-recorder/native-host"
INSTALLED_HOST="$INSTALL_DIR/run-host.sh"
INSTALLED_JS="$INSTALL_DIR/session-recorder-host.js"
INSTALLED_LOG="$INSTALL_DIR/host.log"

echo "Installing Session Recorder native messaging host..."

# 1. Find node
NODE_PATH=$(which node 2>/dev/null || true)
if [ -z "$NODE_PATH" ] || [ ! -f "$NODE_PATH" ]; then
  for p in "/opt/homebrew/bin/node" \
           "/usr/local/bin/node" \
           "$HOME/.nvm/versions/node/$(ls ~/.nvm/versions/node/ 2>/dev/null | sort -V | tail -1)/bin/node"; do
    if [ -f "$p" ]; then NODE_PATH="$p"; break; fi
  done
fi
if [ -z "$NODE_PATH" ] || [ ! -f "$NODE_PATH" ]; then
  echo "ERROR: could not find node. Install node.js and re-run." >&2
  exit 1
fi
NODE_MAJOR=$("$NODE_PATH" -e 'console.log(process.versions.node.split(".")[0])')
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "ERROR: Node.js 18+ required (found $("$NODE_PATH" --version) at $NODE_PATH)." >&2
  echo "session-recorder-host.js uses ESM imports node <18 can't run — it would install" >&2
  echo "silently but fail only when Chrome first launches it. Upgrade node and re-run." >&2
  exit 1
fi
echo "Using node: $NODE_PATH ($("$NODE_PATH" --version))"

# 2. Install CLI dependencies (env-paths, ws, trash) — every skill command that
# shells out to cli/index.js (analyze/list/bundle) needs these. Without this,
# install reports success but the first /session-analyzer run fails deep inside
# the CLI with "Cannot find package 'env-paths'".
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
if [ ! -d "$REPO_ROOT/node_modules" ]; then
  echo "Installing CLI dependencies (npm ci)..."
  (cd "$REPO_ROOT" && npm ci --no-audit --no-fund)
fi

# 3. Copy the host to the TCC-safe install location
mkdir -p "$INSTALL_DIR"
cp "$SCRIPT_DIR/session-recorder-host.js" "$INSTALLED_JS"
chmod +x "$INSTALLED_JS"

# 4. session-recorder-host.js uses ES module imports but the install directory
# has no package.json — declare the module type explicitly so node doesn't fail
# with "Cannot use import statement outside a module".
cat > "$INSTALL_DIR/package.json" << 'EOF'
{
  "name": "session-recorder-native-host",
  "version": "0.1.0",
  "type": "module",
  "private": true
}
EOF

# 5. Write run-host.sh referencing the installed paths
cat > "$INSTALLED_HOST" << EOF
#!/bin/bash
LOG="$INSTALLED_LOG"
exec 2>>"\$LOG"
echo "[run-host] launched at \$(date)" >&2
exec "$NODE_PATH" "$INSTALLED_JS" "\$@"
EOF
chmod +x "$INSTALLED_HOST"

# 6. Generate the manifest with the installed host path and write it straight
# to Chrome's NativeMessagingHosts directory. Never mutate $MANIFEST_SRC (the
# tracked file in native-host/) in place — that leaves every install dirtying
# git with a machine-specific absolute path, which then ships to whoever
# pulls next if it gets committed by accident.
mkdir -p "$MANIFEST_DEST_DIR"
python3 -c "
import json
with open('$MANIFEST_SRC') as f: m = json.load(f)
m['path'] = '$INSTALLED_HOST'
with open('$MANIFEST_DEST', 'w') as f: json.dump(m, f, indent=2)
print('Wrote manifest to:', '$MANIFEST_DEST')
"

# 7. Store the CLI path so the session-analyzer skill can find it regardless
# of where the repo was cloned. Stored at a fixed OS path the skill reads.
CLI_PATH="$SCRIPT_DIR/../cli/index.js"
CLI_PATH_FILE="$HOME/Library/Application Support/session-recorder/cli-path"
if [ -f "$CLI_PATH" ]; then
  echo "$(cd "$(dirname "$CLI_PATH")" && pwd)/$(basename "$CLI_PATH")" > "$CLI_PATH_FILE"
  echo "✓ CLI path stored: $(cat "$CLI_PATH_FILE")"
else
  echo "⚠ CLI not found at $CLI_PATH — skipping cli-path registration"
fi

# 8. Install the Claude Code plugin so /session-analyzer is available globally
# in any Claude Code session, not just this repo.
#
# ~/.claude/skills/<name>/ is Claude Code's auto-load directory: anything with
# a valid .claude-plugin/plugin.json dropped there loads next session as
# <name>@skills-dir — no marketplace registration needed. (Copying into
# ~/.claude/plugins/cache/ instead does NOT work: that cache dir is only read
# via installed_plugins.json + settings.json's enabledPlugins, which this
# script can't safely write, so the plugin silently never loads no matter
# how many times you re-run this script.)
#
# Clean up any leftover copy from that old, non-working install path so it
# doesn't sit around confusing future debugging.
rm -rf "$HOME/.claude/plugins/cache/session-recorder" 2>/dev/null || true

PLUGIN_SRC="$SCRIPT_DIR/../plugin"
PLUGIN_DEST="$HOME/.claude/skills/session-recorder"

if [ -d "$PLUGIN_SRC" ]; then
  mkdir -p "$PLUGIN_DEST"
  cp -r "$PLUGIN_SRC/." "$PLUGIN_DEST/"
  if [ -f "$PLUGIN_DEST/.claude-plugin/plugin.json" ]; then
    echo "✓ Claude Code plugin installed:"
    echo "  Plugin: $PLUGIN_DEST"
    echo "  Skill:  /session-analyzer (after restarting Claude Code)"
  else
    echo "⚠ Plugin copy to $PLUGIN_DEST looks incomplete (no .claude-plugin/plugin.json) — re-run this script" >&2
  fi
else
  echo "⚠ Plugin directory not found at $PLUGIN_SRC — skipping Claude plugin install"
fi

echo ""
echo "✓ Native messaging host installed:"
echo "  Host script: $INSTALLED_HOST"
echo "  Manifest:    $MANIFEST_DEST"
echo "  Log file:    $INSTALLED_LOG"
echo ""
echo "Extension ID: cafgdfcfdckmnbmgchdmlkddnlhgeiii"
echo ""
echo "Next steps:"
echo "  1. In Chrome → chrome://extensions → Load unpacked → select dist/extension"
echo "  2. Record a session and stop — it auto-imports to ~/Library/Application Support/session-recorder/sessions/"
echo "  3. Restart Claude Code (quit and reopen, or start a new session) so it picks up the plugin"
echo "  4. In any Claude Code session, run: /session-analyzer"
echo ""
echo "Note: Re-run this script if you update the native host or plugin."
