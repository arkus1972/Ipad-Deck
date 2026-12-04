# iPad Deck

A self-hosted control panel for your Mac that runs in Safari on an iPad, including very old ones
(tested on an iPad mini 1 with iOS 9.3.5). Think of it as a big touch "stream deck" for launching apps,
opening websites, controlling music and volume, and running shortcuts or scripts on the Mac.

The server is a single Python 3 file using only the standard library. The panel is plain ES5
JavaScript, so it works in old Safari versions with no build step.

## Features

- App tiles with the real macOS app icons; hold a tile to quit the app (optional)
- Website tiles with the site's own icon (fetched once from that site and cached)
- Media controls (play/pause, next, previous) for Spotify or Music, volume slider and mute
- Audio output switching (speakers, headphones, displays) from the bottom bar
- Keyboard shortcuts, Apple Shortcuts, AppleScript and shell commands as tile actions
- Several pages: tap the tabs or swipe left/right on the tiles
- Rearrange tiles by holding one and dragging it; remove with ×
- Editor at `/edit` with a 1:1 preview of the iPad screen: layouts, icon size, labels,
  black-and-white icons (all pages, one page or one tile)
- Keeps the iPad awake while the Mac answers; when the Mac is shut down the panel goes black
  and the iPad locks itself after its Auto-Lock time (option in the editor, on by default)
- Double-tap an app tile to quit the app, like Cmd+Q (option in the editor)

## Requirements

- macOS with Python 3 (`python3`; the one from the Xcode command line tools is fine)
- Xcode command line tools for the audio output helper: `xcode-select --install`
- An iPad (or any device with a browser) on the same local network as the Mac

## Install

```bash
git clone https://github.com/<your-account>/ipad-deck.git
cd ipad-deck
./install.sh
```

`install.sh` starts the server at login (LaunchAgent `com.ipaddeck.server`), builds the audio helper,
creates `config.json` from `config.example.json` with a random access token, and prints the panel address,
for example `http://192.168.1.20:8765/?token=...`. Open that address in Safari on the iPad and use
**Share → Add to Home Screen** for a full-screen app.

Remove the autostart with `./uninstall.sh`. The log is in `~/Library/Logs/ipaddeck.log`.

### Permissions

Tiles that press keys (screenshot, Spotlight, lock screen and similar) need the Accessibility permission:
**System Settings → Privacy & Security → Accessibility**, click **+** and add the Python app that runs the server.
The exact path is shown by `ps -o comm= -p $(lsof -ti tcp:8765)`; for the Xcode Python it is
`/Applications/Xcode.app/Contents/Developer/Library/Frameworks/Python3.framework/Versions/3.9/Resources/Python.app`.
macOS may also ask once whether Python may control Spotify or Music.

## Configuration

Everything is in `config.json` and can be edited in the browser at `/edit` (use the same `?token=`).
Tile action types: `app`, `open` (website, file or folder), `keys` (e.g. `cmd+shift+3`), `shortcut`,
`applescript`, `shell`, `media`, `volume`, `output`, `quit`, `hide`.

## Security

- Use it on your home network only. Never forward port 8765 on your router or expose it to the internet.
- Every API call needs the token. Anyone who has the panel address with the token can run the tile actions,
  and through the editor can add new ones, including shell commands. Treat the address like a password.
- To change the token, stop the server, edit `token` in `config.json`, and start it again
  (`launchctl kickstart -k gui/$(id -u)/com.ipaddeck.server`).

## Po polsku

iPad Deck to panel sterowania Makiem w przeglądarce iPada, także bardzo starego (iOS 9). Kafle uruchamiają
aplikacje i strony, sterują muzyką i głośnością, przełączają wyjście dźwięku i wykonują skróty.

Instalacja: `./install.sh`, a potem na iPadzie otwórz w Safari wypisany adres z tokenem i dodaj go do ekranu
początkowego. Edytor kafli jest pod `/edit`. Kafle z klawiszami wymagają uprawnienia w
Ustawienia systemowe → Prywatność i ochrona → Ułatwienia dostępu (dodaj Pythona).
Panel nie pozwala iPadowi zasnąć, dopóki Mac odpowiada (ukryte, wyciszone wideo `static/keepawake.mp4`,
uruchamiane pierwszym dotknięciem panelu; plik generuje `tools/make-keepawake-video.swift`). Po wyłączeniu Maca ekran robi się czarny,
a iPad blokuje się sam po czasie z Ustawienia → Ogólne → Autoblokada (opcja w edytorze, domyślnie włączona).
Używaj tylko w sieci domowej i nie przekierowuj portu 8765 na routerze.

## License

MIT, see [LICENSE](LICENSE).
