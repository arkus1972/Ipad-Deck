#!/bin/bash
# Installs iPad Deck as a LaunchAgent (starts at login, restarts if it stops).
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PY="$(command -v python3)"
LABEL="com.ipaddeck.server"
AGENTS="$HOME/Library/LaunchAgents"
PLIST="$AGENTS/$LABEL.plist"
mkdir -p "$AGENTS" "$HOME/Library/Logs"

# Older installs used a different label: stop and remove them so only one server uses the port.
for OLD in "$AGENTS"/*ipaddeck*.plist; do
  [ -e "$OLD" ] && [ "$OLD" != "$PLIST" ] || continue
  launchctl bootout "gui/$(id -u)" "$OLD" 2>/dev/null || true
  rm -f "$OLD"
done

cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$PY</string><string>$DIR/server.py</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/ipaddeck.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/ipaddeck.log</string>
</dict></plist>
PL

# Audio output switcher (CoreAudio) - needs the Xcode command line tools (swiftc).
if command -v swiftc >/dev/null 2>&1; then
  mkdir -p "$DIR/bin" && swiftc -O "$DIR/tools/audioout.swift" -o "$DIR/bin/audioout"
else
  echo "Note: swiftc not found - audio output switching will not work (run: xcode-select --install)."
fi

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

# The server creates config.json (from config.example.json) and a random token on first start.
read_token() { "$PY" -c 'import json,sys; print(json.load(open(sys.argv[1])).get("token",""))' "$DIR/config.json" 2>/dev/null || true; }
TOKEN=""
for _ in 1 2 3 4 5 6 7 8 9 10; do TOKEN="$(read_token)"; [ -n "$TOKEN" ] && break; sleep 0.5; done
PORT="$("$PY" -c 'import json,sys; print(json.load(open(sys.argv[1])).get("port",8765))' "$DIR/config.json" 2>/dev/null || echo 8765)"
echo "Done. On the iPad open one of these addresses in Safari (then Share > Add to Home Screen):"
for IF in en0 en1 bridge100; do
  IP="$(ipconfig getifaddr $IF 2>/dev/null)" && echo "  http://$IP:$PORT/?token=$TOKEN   ($IF)"
done
echo "Keep the token private: anyone with it can run the actions on this Mac."
echo "Log: ~/Library/Logs/ipaddeck.log"
