#!/usr/bin/env python3
"""iPad Deck - prosty serwer panelu sterowania dla Mac mini.

Tylko biblioteka standardowa Pythona 3. Uruchom:  python3 server.py
Potem na iPadzie otwórz  http://<adres-maca>:8765
"""
import hmac
import json
import re
import secrets
import shutil
import os
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn
from urllib.parse import urlparse, parse_qs

BASE = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.environ.get("DECK_CONFIG", os.path.join(BASE, "config.json"))
EXAMPLE_CONFIG = os.path.join(BASE, "config.example.json")
# Token do przepisania na iPadzie: bez znaków mylących się ze sobą (i/l/1, o/0), ~59 bitów.
TOKEN_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
MAX_BODY = 1024 * 1024  # edytor wysyła całą konfigurację; więcej nie przyjmujemy
STATIC = os.path.join(BASE, "static")

# Klawisze specjalne -> kody klawiszy macOS (dla akcji "keys")
KEY_CODES = {
    "return": 36, "enter": 76, "tab": 48, "space": 49, "delete": 51, "esc": 53, "escape": 53,
    "left": 123, "right": 124, "down": 125, "up": 126,
    "home": 115, "end": 119, "pageup": 116, "pagedown": 121, "forwarddelete": 117,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100,
    "f9": 101, "f10": 109, "f11": 103, "f12": 111, "f13": 105, "f14": 107, "f15": 113,
    "f16": 106, "f17": 64, "f18": 79, "f19": 80, "f20": 90,
    # Cyfry jako kody klawiszy: "keystroke" cyfry z cmd+shift nie wyzwala skrótów systemowych (np. zrzut ekranu).
    "1": 18, "2": 19, "3": 20, "4": 21, "5": 23, "6": 22, "7": 26, "8": 28, "9": 25, "0": 29,
}
MODIFIERS = {
    "cmd": "command down", "command": "command down",
    "shift": "shift down",
    "alt": "option down", "opt": "option down", "option": "option down",
    "ctrl": "control down", "control": "control down",
}
# Klawisze multimedialne (NX_KEYTYPE) wysyłane przez Cocoa/JXA
MEDIA_KEYS = {"play": 16, "next": 17, "previous": 18, "volup": 0, "voldown": 1, "mute": 7}


APP_DIRS = ["/Applications", "/System/Applications", "/System/Applications/Utilities",
            "/Applications/Utilities", os.path.expanduser("~/Applications")]
CACHE = os.path.join(BASE, ".cache")
AUDIOOUT = os.path.join(BASE, "bin", "audioout")  # kompiluje install.sh z tools/audioout.swift
_state_cache = {"t": 0, "data": None}
_state_lock = threading.Lock()


def find_app(name):
    """Zwraca ścieżkę do .app po nazwie (np. "Safari"). Ścieżki są odrzucane."""
    if not name or "/" in name or name.startswith("."):
        return None
    for d in APP_DIRS:
        p = os.path.join(d, name + ".app")
        if os.path.isdir(p):
            return p
    try:
        out = subprocess.run(["mdfind", "kMDItemContentType == 'com.apple.application-bundle' && "
                              "kMDItemDisplayName == '%s'" % name.replace("'", "")],
                             capture_output=True, text=True, timeout=5).stdout.split("\n")
        for line in out:
            if line.endswith(".app"):
                return line
    except Exception:
        pass
    return None


def app_icon_png(name):
    """Wyciąga ikonę aplikacji do PNG (cache). Zwraca ścieżkę lub None."""
    import plistlib
    safe = "".join(c for c in name if c.isalnum() or c in " -_.") or "app"
    out = os.path.join(CACHE, safe + ".png")
    if os.path.exists(out):
        return out
    app = find_app(name)
    if not app:
        return None
    try:
        with open(os.path.join(app, "Contents", "Info.plist"), "rb") as f:
            info = plistlib.load(f)
        icon = info.get("CFBundleIconFile") or "AppIcon"
        if not icon.endswith(".icns"):
            icon += ".icns"
        icns = os.path.join(app, "Contents", "Resources", icon)
        if not os.path.exists(icns):
            return None
        os.makedirs(CACHE, exist_ok=True)
        subprocess.run(["sips", "-s", "format", "png", "-Z", "160", icns, "--out", out],
                       capture_output=True, timeout=15)
        return out if os.path.exists(out) else None
    except Exception:
        return None


def list_apps():
    names = set()
    for d in APP_DIRS:
        try:
            for n in os.listdir(d):
                if n.endswith(".app"):
                    names.add(n[:-4])
        except OSError:
            pass
    return sorted(names, key=lambda x: x.lower())


def list_shortcuts():
    try:
        out = subprocess.run(["shortcuts", "list"], capture_output=True, text=True, timeout=10).stdout
        return [l.strip() for l in out.split("\n") if l.strip()]
    except Exception:
        return []


def osa(script, timeout=5):
    p = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=timeout)
    return p.stdout.strip()


def list_outputs():
    """Wyjścia audio z pomocnika CoreAudio: [{uid, name, kind, current}]."""
    if not os.path.exists(AUDIOOUT):
        return []
    try:
        p = subprocess.run([AUDIOOUT, "list"], capture_output=True, text=True, timeout=5)
        return json.loads(p.stdout) if p.returncode == 0 else []
    except (subprocess.TimeoutExpired, ValueError, OSError):
        return []


# Adresy Maca w LAN: panel przełącza się na inny, gdy bieżący przestanie odpowiadać
# (np. Mac przeszedł z Wi-Fi na Ethernet). Pomijamy loopback, link-local i interfejsy wirtualne.
SKIP_IFACES = ("lo", "bridge", "utun", "awdl", "llw", "anpi", "gif", "stf", "ap")
ADDR_TTL = 30
_addr_cache = {"t": 0, "data": []}
# 1x1 przezroczysty GIF - sonda dostępności (bez tokenu, nic nie ujawnia).
PING_GIF = b"GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;"


def parse_ifconfig(text):
    """Zwraca adresy IPv4 z wyjścia ifconfig, bez interfejsów z SKIP_IFACES i bez 127.x / 169.254.x."""
    out, iface = [], ""
    for line in text.splitlines():
        if line and not line[0].isspace():
            iface = line.split(":", 1)[0]
            continue
        m = re.match(r"\s+inet (\d+\.\d+\.\d+\.\d+)", line)
        if not m or iface.startswith(SKIP_IFACES):
            continue
        ip = m.group(1)
        if ip.startswith(("127.", "169.254.")) or ip in out:
            continue
        out.append(ip)
    return out


def lan_addresses():
    now = time.time()
    if now - _addr_cache["t"] < ADDR_TTL:
        return _addr_cache["data"]
    addrs = []
    try:
        addrs = parse_ifconfig(subprocess.run(["/sbin/ifconfig"], capture_output=True, text=True, timeout=3).stdout)
    except (OSError, subprocess.SubprocessError) as e:
        sys.stderr.write("ifconfig: %s\n" % e)
    try:
        name = subprocess.run(["/usr/sbin/scutil", "--get", "LocalHostName"], capture_output=True,
                              text=True, timeout=3).stdout.strip()
        if name:
            addrs.append(name + ".local")
    except (OSError, subprocess.SubprocessError) as e:
        sys.stderr.write("scutil: %s\n" % e)
    _addr_cache.update(t=now, data=addrs)
    return addrs


def get_state(cfg):
    """Głośność, wyciszenie i które aplikacje z kafli są uruchomione (cache 1 s)."""
    import time
    with _state_lock:
        if _state_cache["data"] and time.time() - _state_cache["t"] < 1.0:
            return _state_cache["data"]
        data = {"volume": None, "muted": None, "running": {}}
        try:
            v = osa('set s to get volume settings\nreturn (output volume of s as text) & "," & (output muted of s as text)')
            vol, muted = v.split(",")
            data["volume"] = int(vol) if vol.isdigit() else None
            data["muted"] = muted.strip() == "true"
        except Exception:
            pass
        apps = set()
        for page in cfg.get("pages", []):
            for b in page.get("buttons", []):
                if b.get("app"):
                    apps.add(b["app"])
        if apps:
            try:
                procs = osa('tell application "System Events" to get name of every application process')
                running = set(x.strip() for x in procs.split(","))
                for a in apps:
                    data["running"][a] = a in running
            except Exception:
                pass
        data["outputs"] = list_outputs()
        try:
            data["rev"] = int(os.path.getmtime(CONFIG_PATH))
        except OSError:
            pass
        _state_cache.update(t=time.time(), data=data)
        return data


def save_config(cfg):
    tmp = CONFIG_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    if os.path.exists(CONFIG_PATH):
        import shutil
        shutil.copyfile(CONFIG_PATH, CONFIG_PATH + ".bak")
    os.replace(tmp, CONFIG_PATH)


def load_config():
    with open(CONFIG_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def as_quote(s):
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def keys_to_applescript(combo):
    """'cmd+shift+4' -> AppleScript dla System Events."""
    parts = [p.strip().lower() for p in combo.split("+") if p.strip()]
    mods = [MODIFIERS[p] for p in parts if p in MODIFIERS]
    keys = [p for p in parts if p not in MODIFIERS]
    if len(keys) != 1:
        raise ValueError("Skrót musi mieć dokładnie jeden klawisz główny: %r" % combo)
    key = keys[0]
    using = (" using {%s}" % ", ".join(mods)) if mods else ""
    if key in KEY_CODES:
        action = "key code %d%s" % (KEY_CODES[key], using)
    else:
        action = "keystroke %s%s" % (as_quote(key), using)
    return 'tell application "System Events" to ' + action


def media_key_jxa(name):
    code = MEDIA_KEYS[name]
    return (
        "ObjC.import('Cocoa');"
        "function k(down){var flags=down?0xa00:0xb00;var data1=(%d<<16)|(down?0xa:0xb)<<8;"
        "var ev=$.NSEvent.otherEventWithTypeLocationModifierFlagsTimestampWindowNumberContextSubtypeData1Data2("
        "14,{x:0,y:0},flags,0,0,$(),8,data1,-1);"
        "$.CGEventPost(0,ev.CGEvent);}k(true);k(false);" % code
    )


# Odtwarzacze sterowane wprost przez AppleScript: systemowe klawisze multimedialne
# (CGEventPost) bywają ignorowane, a polecenie do działającej aplikacji działa zawsze.
PLAYERS = ("Spotify", "Music")
PLAYER_CMDS = {"play": "playpause", "next": "next track", "previous": "previous track"}


def media_script(name):
    """AppleScript do pierwszego działającego odtwarzacza albo None (wtedy klawisz systemowy)."""
    cmd = PLAYER_CMDS.get(name)
    if not cmd:
        return None
    for app in PLAYERS:
        r = subprocess.run(["pgrep", "-xq", app], capture_output=True)
        if r.returncode == 0:
            return "tell application %s to %s" % (as_quote(app), cmd)
    return None


BARE_DOMAIN = re.compile(r"^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[/?#].*)?$", re.I)


def open_target(v):
    """Ścieżka z ~ rozwinięta; sam adres strony ("www.facebook.com") dostaje https://."""
    v = os.path.expanduser(v.strip())
    if BARE_DOMAIN.match(v) and not v.lower().endswith(".app"):
        return "https://" + v
    return v


def site_host(action):
    """Host strony dla kafla "open" z adresem www (do ikony strony), inaczej None."""
    if not isinstance(action, dict) or action.get("type") != "open":
        return None
    url = open_target(str(action.get("value", "")))
    if not url.lower().startswith(("http://", "https://")):
        return None
    host = (urlparse(url).hostname or "").lower()
    return host if BARE_DOMAIN.match(host) else None


SITE_ICON_MAX = 1024 * 1024
SITE_MISS_RETRY = 24 * 3600  # strona bez ikony: ponowna próba po dobie
_LINK_RE = re.compile(r"<link\b[^>]*>", re.I)
_ATTR_RE = re.compile(r"""([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""", re.I)


def _fetch(url):
    from urllib.request import Request, urlopen
    req = Request(url, headers={"User-Agent": "Mozilla/5.0 (Macintosh) iPadDeck/1.0"})
    with urlopen(req, timeout=6) as r:
        return r.read(SITE_ICON_MAX), r.geturl()


def _icon_candidates(host):
    """Adresy ikon w kolejności: apple-touch-icon z HTML, inne ikony z HTML, domyślne ścieżki."""
    from urllib.parse import urljoin
    found = []
    try:
        html, base = _fetch("https://%s/" % host)
        for tag in _LINK_RE.findall(html.decode("utf-8", "replace")):
            attrs = {m.group(1).lower(): m.group(2) or m.group(3) or m.group(4) or "" for m in _ATTR_RE.finditer(tag)}
            rel = attrs.get("rel", "").lower()
            if "icon" in rel and attrs.get("href") and not attrs["href"].lower().endswith(".svg"):
                found.append((0 if "apple-touch" in rel else 1, urljoin(base, attrs["href"])))
    except Exception as e:  # strona może nie odpowiadać; zostają domyślne ścieżki
        sys.stderr.write("siteicon %s: %s\n" % (host, e))
    found.sort(key=lambda x: x[0])
    urls = [u for _, u in found if u.lower().startswith(("http://", "https://"))]
    return urls + ["https://%s/apple-touch-icon.png" % host, "https://%s/favicon.ico" % host]


def site_icon_png(host):
    """Pobiera ikonę strony, skaluje do 160 px PNG i trzyma w .cache. Zwraca ścieżkę lub None."""
    import time
    out = os.path.join(CACHE, "site-%s.png" % host)
    miss = out + ".miss"
    if os.path.exists(out):
        return out
    if os.path.exists(miss) and time.time() - os.path.getmtime(miss) < SITE_MISS_RETRY:
        return None
    os.makedirs(CACHE, exist_ok=True)
    raw = out + ".download"
    for url in _icon_candidates(host):
        try:
            data, _ = _fetch(url)
            if len(data) < 64:
                continue
            with open(raw, "wb") as f:
                f.write(data)
            subprocess.run(["sips", "-s", "format", "png", "-Z", "160", raw, "--out", out],
                           capture_output=True, timeout=15)
            if os.path.exists(out) and os.path.getsize(out) > 0:
                os.remove(raw)
                return out
        except Exception as e:
            sys.stderr.write("siteicon %s: %s\n" % (url, e))
    if os.path.exists(raw):
        os.remove(raw)
    with open(miss, "w") as f:
        f.write("")
    return None


def run_action(action):
    """Wykonuje jedną akcję. Zwraca (ok, wyjście)."""
    t = action.get("type")
    v = action.get("value", "")
    if t == "shortcut":
        cmd = ["shortcuts", "run", v]
    elif t == "applescript":
        cmd = ["osascript", "-e", v]
    elif t == "shell":
        cmd = ["/bin/zsh", "-lc", v]
    elif t == "keys":
        cmd = ["osascript", "-e", keys_to_applescript(v)]
    elif t == "open":  # aplikacja ("Safari") albo URL/plik
        v = open_target(v)
        cmd = ["open", v] if ("/" in v or ":" in v) else ["open", "-a", v]
    elif t == "app":  # otwórz / przełącz na aplikację
        cmd = ["open", "-a", v]
    elif t == "quit":
        cmd = ["osascript", "-e", 'tell application %s to quit' % as_quote(v)]
    elif t == "hide":
        cmd = ["osascript", "-e", 'tell application "System Events" to set visible of process %s to false' % as_quote(v)]
    elif t == "media":
        script = media_script(v)
        cmd = (["osascript", "-e", script] if script
               else ["osascript", "-l", "JavaScript", "-e", media_key_jxa(v)])
    elif t == "output":  # nazwa lub UID urządzenia, np. "Słuchawki zewnętrzne"
        if not os.path.exists(AUDIOOUT):
            return False, "Brak bin/audioout - uruchom ponownie install.sh"
        cmd = [AUDIOOUT, "set", v]
    elif t == "volume":  # "+10", "-10", "50", "mute", "unmute"
        if v == "mute":
            script = "set volume with output muted"
        elif v == "unmute":
            script = "set volume without output muted"
        elif v[:1] in "+-":
            script = ("set volume output volume ((output volume of (get volume settings)) %s %d)"
                      % (v[0], abs(int(v))))
        else:
            script = "set volume output volume %d" % int(v)
        cmd = ["osascript", "-e", script]
    else:
        return False, "Nieznany typ akcji: %r" % t
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=action.get("timeout", 30))
        out = (p.stdout + p.stderr).strip()
        return p.returncode == 0, out
    except subprocess.TimeoutExpired:
        return False, "Przekroczono czas"
    except Exception as e:  # noqa
        return False, str(e)


def find_button(cfg, button_id):
    for page in cfg.get("pages", []):
        for b in page.get("buttons", []):
            if b.get("id") == button_id:
                return b
    return None


def quit_action(button):
    """Akcja zamknięcia aplikacji kafla (podwójne stuknięcie) albo None, gdy kafel nie dotyczy aplikacji."""
    hold = button.get("hold") or {}
    if hold.get("type") == "quit" and hold.get("value"):
        return hold
    app = button.get("app")
    if not app:
        a = button.get("action") or {}
        v = (a.get("value") or "").strip()
        if a.get("type") == "app":
            app = v
        elif a.get("type") == "open" and v:
            # "open" z adresem strony, URL-em lub ścieżką to nie aplikacja
            target = open_target(v)
            if "/" not in target and ":" not in target:
                app = v
    return {"type": "quit", "value": app} if app else None


def run_button(button, hold=False):
    if hold:
        actions = [button.get("hold")]
    else:
        actions = button.get("actions") or [button.get("action")]
    results = []
    for a in actions:
        if not a:
            continue
        if a.get("type") == "delay":
            threading.Event().wait(float(a.get("value", 0.2)))
            continue
        ok, out = run_action(a)
        results.append(out)
        if not ok:
            return False, "\n".join(results)
    return True, "\n".join(results)


# Ikony aplikacji zmieniają się rzadko: iPad trzyma je tydzień. Pliki panelu (html/js/css)
# iPad sprawdza przy każdym wczytaniu (304, gdy bez zmian), więc wdrożenie od razu dociera.
ICON_CACHE = "public, max-age=604800"
STATIC_CACHE = "no-cache"
MEDIA_CACHE = "max-age=604800"  # keepawake.mp4 się nie zmienia; bez ponownych pytań przy każdym starcie


class Handler(BaseHTTPRequestHandler):
    server_version = "iPadDeck/1.0"
    # Keep-alive: iPad używa jednego połączenia zamiast nowego TCP na każdy plik.
    protocol_version = "HTTP/1.1"
    timeout = 30  # bezczynne połączenie keep-alive zamykamy po 30 s

    def log_message(self, fmt, *args):
        line = re.sub(r"token=[^&\s]*", "token=***", fmt % args)
        sys.stderr.write("%s - %s\n" % (self.address_string(), line))

    def _authorized(self, cfg):
        # Bez tokenu każdy w sieci mógłby przez edytor dodać kafel z poleceniem powłoki,
        # dlatego pusty token nigdy nie otwiera API (main() tworzy go przy starcie).
        token = cfg.get("token") or ""
        if not token:
            return False
        q = parse_qs(urlparse(self.path).query)
        given = q.get("token", [""])[0] or self.headers.get("X-Deck-Token") or ""
        return hmac.compare_digest(given.encode("utf-8"), token.encode("utf-8"))

    def _send(self, code, body, ctype="application/json; charset=utf-8", cache="no-store", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, full, ctype, cache):
        """Plik z ETag/Last-Modified; 304 bez treści, gdy przeglądarka ma aktualną kopię."""
        from email.utils import formatdate
        st = os.stat(full)
        etag = '"%x-%x"' % (int(st.st_mtime), st.st_size)
        extra = {"ETag": etag, "Last-Modified": formatdate(st.st_mtime, usegmt=True)}
        if self.headers.get("If-None-Match") == etag:
            return self._send(304, b"", ctype, cache, extra)
        with open(full, "rb") as f:
            data = f.read()
        if ctype.startswith("video/"):
            # Safari na iOS odtwarza wideo tylko z serwera obsługującego Range (pyta najpierw o bytes=0-1).
            extra["Accept-Ranges"] = "bytes"
            part = self._byte_range(len(data))
            if part == "invalid":
                extra["Content-Range"] = "bytes */%d" % len(data)
                return self._send(416, b"", ctype, cache, extra)
            if part:
                start, end = part
                extra["Content-Range"] = "bytes %d-%d/%d" % (start, end, len(data))
                return self._send(206, data[start:end + 1], ctype, cache, extra)
        return self._send(200, data, ctype, cache, extra)

    def _byte_range(self, size):
        """Pojedynczy zakres z nagłówka Range: (start, end), None gdy brak/nieobsługiwany, "invalid" gdy poza plikiem."""
        m = re.match(r"^bytes=(\d*)-(\d*)$", (self.headers.get("Range") or "").strip())
        if not m or not (m.group(1) or m.group(2)):
            return None
        if m.group(1):
            start = int(m.group(1))
            end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
        else:
            start, end = max(size - int(m.group(2)), 0), size - 1
        if start >= size or start > end:
            return "invalid"
        return start, end

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False))

    def _body(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return {}
        if n > MAX_BODY:
            self.close_connection = True  # nieprzeczytana treść zostałaby w połączeniu keep-alive
            return {}
        if n <= 0:
            return {}
        try:
            data = json.loads(self.rfile.read(n).decode("utf-8"))
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    def do_GET(self):
        path = urlparse(self.path).path
        q = parse_qs(urlparse(self.path).query)
        if path.startswith("/api/"):
            cfg = load_config()
            if not self._authorized(cfg):
                return self._json(401, {"error": "Zły token"})
            if path == "/api/config":
                if q.get("full"):
                    full = dict(cfg)
                    full.pop("token", None)
                    return self._json(200, full)
                # Do panelu nie wysyłamy akcji - tylko wygląd.
                pages = []
                for p in cfg.get("pages", []):
                    btns = []
                    for b in p.get("buttons", []):
                        d = {k: b.get(k) for k in ("id", "label", "icon", "color", "accent", "app", "iconSize", "hideLabel", "iconMono")}
                        d["hold"] = bool(b.get("hold"))
                        d["quit"] = bool(quit_action(b))
                        d["site"] = site_host(b.get("action"))
                        btns.append(d)
                    pages.append({"name": p.get("name", ""), "columns": p.get("columns", cfg.get("columns", 5)),
                                  "rows": p.get("rows", cfg.get("rows", 2)), "iconSize": p.get("iconSize"),
                                  "iconMono": p.get("iconMono"), "buttons": btns})
                return self._json(200, {"title": cfg.get("title", "Deck"), "theme": cfg.get("theme", ""),
                                        "strip": cfg.get("strip", True), "iconSize": cfg.get("iconSize", 1),
                                        "hideNumbers": cfg.get("hideNumbers", False),
                                        "iconMono": cfg.get("iconMono", False),
                                        "keepAwake": cfg.get("keepAwake", True),
                                        "doubleTapQuit": cfg.get("doubleTapQuit", True),
                                        "addresses": lan_addresses(), "pages": pages})
            if path == "/api/state":
                return self._json(200, get_state(cfg))
            if path == "/api/apps":
                return self._json(200, list_apps())
            if path == "/api/shortcuts":
                return self._json(200, list_shortcuts())
            return self._json(404, {"error": "Not found"})
        if path == "/ping.gif":
            return self._send(200, PING_GIF, "image/gif")
        if path.startswith("/siteicon/"):
            # Tylko strony z kafli w konfiguracji - serwer nie pobiera dowolnych adresów.
            host = path[len("/siteicon/"):].lower()
            if host.endswith(".png"):
                host = host[:-4]
            allowed = {site_host(b.get("action")) for p in load_config().get("pages", []) for b in p.get("buttons", [])}
            png = site_icon_png(host) if host in allowed and host else None
            if png:
                return self._send_file(png, "image/png", ICON_CACHE)
            return self._send(404, "", "text/plain")
        if path.startswith("/appicon/"):
            from urllib.parse import unquote
            name = unquote(path[len("/appicon/"):])
            if name.endswith(".png"):
                name = name[:-4]
            png = app_icon_png(name)
            if png:
                return self._send_file(png, "image/png", ICON_CACHE)
            return self._send(404, "", "text/plain")
        if path in ("/", ""):
            path = "/index.html"
        if path == "/edit":
            path = "/edit.html"
        name = path.lstrip("/")
        full = os.path.normpath(os.path.join(STATIC, name))
        if full.startswith(STATIC + os.sep) and os.path.isfile(full):
            ext = name.rsplit(".", 1)[-1]
            ctype = {"html": "text/html; charset=utf-8", "js": "application/javascript; charset=utf-8",
                     "css": "text/css; charset=utf-8", "png": "image/png", "svg": "image/svg+xml",
                     "json": "application/json", "mp4": "video/mp4"}.get(ext, "application/octet-stream")
            return self._send_file(full, ctype, MEDIA_CACHE if ext == "mp4" else STATIC_CACHE)
        self._send(404, "Not found", "text/plain")

    def do_POST(self):
        path = urlparse(self.path).path
        # Treść czytamy zawsze: nieprzeczytane "{}" zostałoby w połączeniu keep-alive i zepsuło
        # następne żądanie iPada ("{}GET /api/state" -> 501).
        body = self._body()
        cfg = load_config()
        if not self._authorized(cfg):
            return self._json(401, {"ok": False, "error": "Zły token"})
        if path.startswith("/api/press/") or path.startswith("/api/hold/"):
            hold = path.startswith("/api/hold/")
            b = find_button(cfg, path.split("/", 3)[3])
            if not b or (hold and not b.get("hold")):
                return self._json(404, {"ok": False, "error": "Brak przycisku"})
            ok, out = run_button(b, hold)
            _state_cache["t"] = 0
            self.log_message("%s %s -> %s %s", "hold" if hold else "press", b.get("id"),
                             "OK" if ok else "BŁĄD", out[:200])
            return self._json(200 if ok else 500, {"ok": ok, "output": out[:500]})
        if path.startswith("/api/quit/"):
            b = find_button(cfg, path.split("/", 3)[3])
            a = quit_action(b) if b else None
            if not a:
                return self._json(404, {"ok": False, "error": "Kafel nie dotyczy aplikacji"})
            ok, out = run_action(a)
            _state_cache["t"] = 0
            self.log_message("quit %s -> %s %s", b.get("id"), "OK" if ok else "BŁĄD", out[:200])
            return self._json(200 if ok else 500, {"ok": ok, "output": out[:500]})
        if path == "/api/volume":
            v = max(0, min(100, int(body.get("value", 50))))
            ok, out = run_action({"type": "volume", "value": str(v)})
            _state_cache["t"] = 0
            return self._json(200 if ok else 500, {"ok": ok, "output": out})
        if path.startswith("/api/media/"):
            name = path[len("/api/media/"):]
            if name not in MEDIA_KEYS:
                return self._json(404, {"ok": False})
            ok, out = run_action({"type": "media", "value": name})
            return self._json(200 if ok else 500, {"ok": ok, "output": out})
        if path == "/api/output":
            want = body.get("uid") or ""
            if not isinstance(want, str) or not want:
                return self._json(400, {"ok": False, "error": "Brak urządzenia"})
            ok, out = run_action({"type": "output", "value": want})
            _state_cache["t"] = 0
            self.log_message("output %s -> %s %s", want, "OK" if ok else "BŁĄD", out[:200])
            return self._json(200 if ok else 500, {"ok": ok, "output": out[:500], "error": None if ok else out[:200]})
        if path == "/api/mute":
            st = get_state(cfg)
            ok, out = run_action({"type": "volume", "value": "unmute" if st.get("muted") else "mute"})
            _state_cache["t"] = 0
            return self._json(200 if ok else 500, {"ok": ok, "output": out})
        if path == "/api/remove":
            try:
                page = cfg["pages"][int(body.get("page", 0))]
            except (IndexError, ValueError, KeyError):
                return self._json(400, {"ok": False, "error": "Zła strona"})
            bs = page.get("buttons", [])
            keep = [b for b in bs if b.get("id") != body.get("id")]
            if len(keep) == len(bs):
                return self._json(409, {"ok": False, "error": "Nie ma takiego kafla, odśwież panel"})
            page["buttons"] = keep
            save_config(cfg)
            _state_cache["t"] = 0
            return self._json(200, {"ok": True})
        if path == "/api/order":
            try:
                page = cfg["pages"][int(body.get("page", 0))]
            except (IndexError, ValueError, KeyError):
                return self._json(400, {"ok": False, "error": "Zła strona"})
            ids = body.get("ids") or []
            by_id = dict((b.get("id"), b) for b in page.get("buttons", []))
            if sorted(ids) != sorted(by_id.keys()):
                return self._json(409, {"ok": False, "error": "Konfiguracja się zmieniła, odśwież panel"})
            page["buttons"] = [by_id[i] for i in ids]
            save_config(cfg)
            _state_cache["t"] = 0
            return self._json(200, {"ok": True})
        if path == "/api/config":
            new = body
            if not isinstance(new.get("pages"), list):
                return self._json(400, {"ok": False, "error": "Zły format"})
            new["token"] = cfg.get("token", "")  # tokenu nie da się zmienić z edytora
            for k in ("port", "host"):
                if k in cfg:
                    new[k] = cfg[k]
            save_config(new)
            _state_cache["t"] = 0
            return self._json(200, {"ok": True})
        self._json(404, {"error": "Not found"})


class Server(ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def ensure_config():
    """Pierwsze uruchomienie: config z przykładu i losowy token. Zwraca konfigurację."""
    if not os.path.exists(CONFIG_PATH):
        shutil.copyfile(EXAMPLE_CONFIG, CONFIG_PATH)
    cfg = load_config()
    if not cfg.get("token"):
        cfg["token"] = "".join(secrets.choice(TOKEN_ALPHABET) for _ in range(12))
        save_config(cfg)
    return cfg


def main():
    cfg = ensure_config()
    host = cfg.get("host", "0.0.0.0")
    port = int(cfg.get("port", 8765))
    print("iPad Deck działa na porcie %d  (config: %s)" % (port, CONFIG_PATH))
    print("Otwórz na iPadzie: http://<adres-maca>:%d/?token=%s" % (port, cfg["token"]), flush=True)
    Server((host, port), Handler).serve_forever()


if __name__ == "__main__":
    main()
