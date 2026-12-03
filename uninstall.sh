#!/bin/bash
# Removes the iPad Deck LaunchAgent (the files in this folder stay).
for PLIST in "$HOME/Library/LaunchAgents"/*ipaddeck*.plist; do
  [ -e "$PLIST" ] || continue
  launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
done
echo "Autostart removed."
