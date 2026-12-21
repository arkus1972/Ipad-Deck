/* iPad Deck - panel. Celowo ES5 (bez let/const/strzałek/fetch), żeby działał na iPadzie z iOS 9. */
(function () {
  var cfg = null, pages = [], current = 0, state = {}, dragging = false, arranging = false, layout = null, cells = [], drag = null;
  // Token z adresu; zapamiętany, żeby panel działał też po otwarciu bez ?token= (np. z ekranu początkowego).
  var token = (location.search.match(/[?&]token=([^&]+)/) || [])[1] || "";
  try {
    if (token) localStorage.setItem("deckToken", token);
    else token = localStorage.getItem("deckToken") || "";
  } catch (e) { /* tryb prywatny Safari na iOS 9 blokuje localStorage - zostaje token z adresu */ }
  var $ = function (id) { return document.getElementById(id); };
  var grid = $("grid"), tabs = $("tabs"), strip = $("strip"), statusEl = $("status"), statusTimer, tileEls = {};
  var isTouch = "ontouchstart" in window;

  try { current = parseInt(localStorage.getItem("deckPage") || "0", 10) || 0; } catch (e) {}
  // Po przełączeniu na inny adres Maca (patrz niżej) strona przychodzi z ?page=, a localStorage nowego adresu jest pusty.
  var urlPage = (location.search.match(/[?&]page=(\d+)/) || [])[1];
  if (urlPage) current = parseInt(urlPage, 10) || 0;
  if (token) $("edit").href = "edit?token=" + token;
  // Pełny ekran (aplikacja z ekranu początkowego, iOS) przetrwa tylko nawigację z JS - zwykły link otwiera Safari.
  $("edit").onclick = function (e) {
    e.preventDefault();
    if (arranging) stopArrange();
    else window.location.href = this.href;
  };

  function q(url) { return url + (token ? (url.indexOf("?") < 0 ? "?" : "&") + "token=" + token : ""); }

  function xhr(method, url, body, cb, timeoutMs) {
    var r = new XMLHttpRequest();
    r.open(method, q(url), true);
    r.timeout = timeoutMs || 35000;
    r.setRequestHeader("Content-Type", "application/json");
    r.onreadystatechange = function () {
      if (r.readyState !== 4) return;
      var data = null;
      try { data = JSON.parse(r.responseText); } catch (e) {}
      if (cb) cb(r.status, data);
    };
    r.send(body ? JSON.stringify(body) : (method === "POST" ? "{}" : null));
  }

  function showStatus(text) {
    statusEl.innerHTML = "";
    statusEl.appendChild(document.createTextNode(text));
    statusEl.style.display = "block";
    clearTimeout(statusTimer);
    statusTimer = setTimeout(function () { statusEl.style.display = "none"; }, 3000);
  }

  function el(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }
  function text(e, t) { e.appendChild(document.createTextNode(t)); return e; }

  /* Dotyk: krótkie naciśnięcie i przytrzymanie (0,6 s). */
  function bindPress(node, baseCls, onPress, onHold) {
    var timer = null, held = false, active = false;
    function start(e) {
      if (e && e.preventDefault) e.preventDefault();
      active = true; held = false;
      node.className = baseCls + " down";
      if (onHold) timer = setTimeout(function () { held = true; node.className = baseCls; onHold(); }, 600);
    }
    function end(e) {
      if (e && e.preventDefault) e.preventDefault();
      clearTimeout(timer);
      if (!active) return;
      active = false;
      node.className = baseCls;
      if (!held) onPress();
    }
    function cancel() { clearTimeout(timer); active = false; node.className = baseCls; }
    if (isTouch) {
      node.addEventListener("touchstart", start, false);
      node.addEventListener("touchend", end, false);
      node.addEventListener("touchcancel", cancel, false);
    } else {
      node.addEventListener("mousedown", start, false);
      node.addEventListener("mouseup", end, false);
      node.addEventListener("mouseleave", cancel, false);
    }
  }

  function flash(node, base, cls) {
    node.className = base + " " + cls;
    setTimeout(function () { node.className = base; }, 650);
  }

  /* ---------- nagłówek ---------- */
  function renderTabs() {
    tabs.innerHTML = "";
    if (pages.length < 2) return;
    for (var i = 0; i < pages.length; i++) {
      var t = el("span", "tab" + (i === current ? " active" : ""), tabs);
      text(t, pages[i].name || ("Strona " + (i + 1)));
      t.setAttribute("data-i", i);
      t.onclick = function () { goPage(parseInt(this.getAttribute("data-i"), 10)); };
    }
  }
  function goPage(i) {
    stopArrange();
    current = (i + pages.length) % pages.length;
    try { localStorage.setItem("deckPage", current); } catch (e) {}
    render();
  }

  /* Przesunięcie palcem w poziomie po kaflach: następna / poprzednia strona (w kółko). */
  var SWIPE_MIN = 60, SWIPE_MS = 600, TAP_SLOP = 12;
  (function bindSwipe() {
    var sx = null, sy = 0, st = 0;
    function pt(e) { return e.changedTouches ? e.changedTouches[0] : e; }
    function start(e) {
      if (e.touches && e.touches.length > 1) { sx = null; return; }
      var t = pt(e); sx = t.clientX; sy = t.clientY; st = Date.now();
    }
    function end(e) {
      if (sx === null) return;
      var t = pt(e), dx = t.clientX - sx, dy = t.clientY - sy;
      sx = null;
      if (arranging || drag || outMenu || pages.length < 2 || Date.now() - st > SWIPE_MS) return;
      if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < 1.5 * Math.abs(dy)) return;
      goPage(current + (dx < 0 ? 1 : -1));
    }
    grid.addEventListener(isTouch ? "touchstart" : "mousedown", start, false);
    grid.addEventListener(isTouch ? "touchend" : "mouseup", end, false);
  })();

  function tick() {
    var d = new Date(), h = d.getHours(), m = d.getMinutes();
    var s = (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
    $("clock").innerHTML = s;
    var big = $("bigclock");
    if (big) big.innerHTML = s;
    var dt = $("date");
    if (dt) {
      var days = ["NIEDZIELA", "PONIEDZIAŁEK", "WTOREK", "ŚRODA", "CZWARTEK", "PIĄTEK", "SOBOTA"];
      dt.innerHTML = days[d.getDay()] + " " + d.getDate() + "." + (d.getMonth() < 9 ? "0" : "") + (d.getMonth() + 1);
    }
  }

  /* ---------- kafle ---------- */
  function renderGrid() {
    grid.innerHTML = "";
    tileEls = {}; cells = [];
    var page = pages[current]; if (!page) return;
    var g = DeckLayout.grid(window.innerWidth, window.innerHeight, cfg.strip, page);
    grid.style.height = g.H + "px";
    layout = { cols: g.cols, cw: g.cw, ch: g.ch, offY: g.offY };
    for (var i = 0; i < page.buttons.length; i++) {
      var b = page.buttons[i];
      var cell = el("div", "cell", grid);
      cell.style.width = Math.round(g.cw) + "px";
      cell.style.height = Math.round(g.ch) + "px";
      var tl = DeckLayout.buildTile(cell, b, i, g, cfg, page, q);
      text(el("span", "close", cell), "×");
      var c = { cell: cell, tile: tl.tile, num: tl.num, b: b, base: tl.base };
      cells.push(c);
      tileEls[b.id] = { tile: tl.tile, led: tl.led, b: b };
      bindTile(c);
    }
    place(null);
    if (arranging) grid.className = "arrange";
    applyState();
  }

  /* pozycje kafli wg kolejności w tablicy cells */
  function place(skip) {
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i];
      c.num.innerHTML = DeckLayout.numText(i);
      if (c === skip) continue;
      var pos = DeckLayout.cellPos(i, layout);
      c.cell.style.left = pos.left + "px";
      c.cell.style.top = pos.top + "px";
    }
  }

  /* ---------- przestawianie (przytrzymaj kafel 0,7 s) ---------- */
  function startArrange() {
    if (arranging) return;
    arranging = true;
    grid.className = "arrange";
    var e = $("edit");
    e.innerHTML = "GOTOWE"; e.className = "done";
    showStatus("Przeciągnij kafel palcem. „×” usuwa kafel. Na koniec GOTOWE.");
  }
  function stopArrange() {
    if (!arranging) return;
    arranging = false;
    grid.className = "";
    var e = $("edit");
    e.innerHTML = "EDYTUJ"; e.className = "";
    var ids = [], changed = false, orig = pages[current].buttons;
    for (var i = 0; i < cells.length; i++) { ids.push(cells[i].b.id); if (orig[i] !== cells[i].b) changed = true; }
    if (!changed) return;
    var nb = []; for (var j = 0; j < cells.length; j++) nb.push(cells[j].b);
    pages[current].buttons = nb;
    xhr("POST", "/api/order", { page: current, ids: ids }, function (status, data) {
      if (status === 200 && data && data.ok) { showStatus("Zapisano kolejność"); state.rev = 0; }
      else { showStatus((data && data.error) || "Nie udało się zapisać kolejności"); load(); }
    });
  }

  function bindTile(c) {
    var timer = null, held = false, active = false, p0 = null;
    function pt(e) { var t = e.changedTouches ? e.changedTouches[0] : e; return { x: t.clientX, y: t.clientY }; }
    function start(e) {
      e.preventDefault();
      var p = pt(e);
      p0 = p;
      if (arranging) {
        var r = c.cell.getBoundingClientRect();
        if (p.x - r.left < 48 && p.y - r.top < 48) { removeTile(c); return; }
        drag = { c: c, x: p.x, y: p.y, l: parseFloat(c.cell.style.left), t: parseFloat(c.cell.style.top) };
        c.cell.className = "cell lift";
        return;
      }
      active = true; held = false;
      c.tile.className = c.base + " down";
      timer = setTimeout(function () { held = true; c.tile.className = c.base; startArrange(); }, 700);
    }
    function end(e) {
      if (e) e.preventDefault();
      clearTimeout(timer);
      if (drag) { endDrag(); return; }
      if (!active) return;
      active = false;
      c.tile.className = c.base;
      if (!held && !arranging) tap(c);
    }
    function cancel() { clearTimeout(timer); active = false; c.tile.className = c.base; if (drag) endDrag(); }
    // Palec przesunięty dalej niż TAP_SLOP to przewijanie stron, nie naciśnięcie kafla.
    function moved(p) {
      if (Math.abs(p.x - p0.x) > TAP_SLOP || Math.abs(p.y - p0.y) > TAP_SLOP) cancel();
    }
    if (isTouch) {
      c.cell.addEventListener("touchstart", start, false);
      c.cell.addEventListener("touchmove", function (e) { if (drag) moveDrag(pt(e)); else if (active) { moved(pt(e)); } }, false);
      c.cell.addEventListener("touchend", end, false);
      c.cell.addEventListener("touchcancel", cancel, false);
    } else {
      c.cell.addEventListener("mousedown", start, false);
      c.cell.addEventListener("mouseup", end, false);
      c.cell.addEventListener("mousemove", function (e) { if (active && !drag) moved(pt(e)); }, false);
    }
  }
  /* „×” w trybie przestawiania: usuwa kafel z panelu (po potwierdzeniu) */
  function removeTile(c) {
    if (!confirm("Usunąć kafel „" + (c.b.label || "") + "” z panelu?")) return;
    var i = cells.indexOf(c); if (i < 0) return;
    cells.splice(i, 1);
    c.cell.parentNode.removeChild(c.cell);
    delete tileEls[c.b.id];
    var bs = pages[current].buttons, j = bs.indexOf(c.b);
    if (j >= 0) bs.splice(j, 1);
    place(null);
    xhr("POST", "/api/remove", { page: current, id: c.b.id }, function (status, data) {
      if (status === 200 && data && data.ok) { showStatus("Usunięto „" + (c.b.label || "") + "”"); state.rev = 0; }
      else { showStatus((data && data.error) || "Nie udało się usunąć"); load(); }
    });
  }
  function moveDrag(p) {
    var d = drag; if (!d) return;
    var nl = d.l + p.x - d.x, nt = d.t + p.y - d.y;
    d.c.cell.style.left = nl + "px"; d.c.cell.style.top = nt + "px";
    var col = Math.max(0, Math.min(layout.cols - 1, Math.floor((nl + layout.cw / 2) / layout.cw)));
    var row = Math.max(0, Math.floor((nt - layout.offY + layout.ch / 2) / layout.ch));
    var to = Math.min(cells.length - 1, row * layout.cols + col);
    var from = -1;
    for (var i = 0; i < cells.length; i++) if (cells[i] === d.c) from = i;
    if (to !== from) { cells.splice(from, 1); cells.splice(to, 0, d.c); place(d.c); }
  }
  function endDrag() {
    var c = drag.c; drag = null;
    c.cell.className = "cell";
    place(null);
  }
  if (!isTouch) document.addEventListener("mousemove", function (e) { if (drag) moveDrag({ x: e.clientX, y: e.clientY }); }, false);

  /* Pierwsze stuknięcie działa od razu (otwiera aplikację); drugie w ciągu DOUBLE_TAP_MS na tym samym
     kaflu aplikacji zamyka ją (jak Cmd+Q). */
  var DOUBLE_TAP_MS = 350, QUIT_FLASH_MS = 2000;
  function tap(c) {
    var now = Date.now();
    if (cfg.doubleTapQuit !== false && c.b.quit && c.lastTap && now - c.lastTap < DOUBLE_TAP_MS) {
      c.lastTap = 0;
      quitApp(c);
      return;
    }
    c.lastTap = now;
    press(c.tile, c.base, c.b, false);
  }
  function quitApp(c) {
    c.tile.quitAt = Date.now();
    flash(c.tile, c.base, "quit");
    var o = tileEls[c.b.id];
    if (o) { o.led.className = "led"; o.led.style.background = ""; o.led.style.boxShadow = ""; }
    xhr("POST", "/api/quit/" + encodeURIComponent(c.b.id), null, function (status, data) {
      if (status === 200 && data && data.ok) { showStatus("Zamknięto „" + (c.b.label || c.b.app || "") + "”"); setTimeout(pollState, 1500); }
      else {
        flash(c.tile, c.base, "err");
        showStatus(status === 0 ? "Brak połączenia z Makiem" : ((data && (data.output || data.error)) || ("Błąd " + status)));
      }
    });
  }

  function press(t, base, b, hold) {
    xhr("POST", (hold ? "/api/hold/" : "/api/press/") + encodeURIComponent(b.id), null, function (status, data) {
      // Odpowiedź na pierwsze stuknięcie przychodzi już po zamknięciu - nie nadpisuj czerwonego błysku.
      if (Date.now() - (t.quitAt || 0) < QUIT_FLASH_MS) return;
      if (status === 200 && data && data.ok) { flash(t, base, hold ? "held" : "ok"); setTimeout(pollState, 700); }
      else {
        flash(t, base, "err");
        showStatus(status === 0 ? "Brak połączenia z Makiem" : ((data && (data.output || data.error)) || ("Błąd " + status)));
      }
    });
  }

  /* ---------- dolny pasek ---------- */
  var vol = { rail: null, fill: null, knob: null, val: null, w: 0, last: 0, sendT: null };
  var outMenu = null;

  function key(parent, x, icon, onPress) {
    var k = el("div", "key", parent);
    k.style.left = x + "px";
    k.innerHTML = deckIcon(icon) + '<span class="led"></span>';
    bindPress(k, "key", onPress, null);
    return k;
  }

  function sec(x, w, cap) {
    var s = el("div", "sec", strip);
    s.style.left = x + "px"; s.style.width = w + "px";
    text(el("span", "cap", s), cap);
    var body = el("div", "body", s);
    return { s: s, body: body, foot: el("div", "foot", s) };
  }
  function vsep(x) { var v = el("div", "vsep", strip); v.style.left = x + "px"; }

  function renderStrip() {
    closeOutMenu();
    vol.out = null; vol.outName = null;
    strip.innerHTML = "";
    if (!cfg.strip) { strip.style.display = "none"; return; }
    strip.style.display = "block";
    var W = window.innerWidth, pad = 24, gap = 24, x = pad;
    var showClock = W >= 900;
    var volW = W - 2 * pad - 84 - 272 - (showClock ? 200 + gap * 2 : 0) - gap * 4;
    // Wycisz
    var m = sec(x, 84, "Wycisz");
    vol.muteKey = key(m.body, 0, "mute", function () {
      xhr("POST", "/api/mute", null, function () { pollState(); });
    });
    vol.muteFoot = m.foot;
    x += 84 + gap; vsep(x); x += gap;
    // Głośność
    var v = sec(x, volW, "Głośność");
    vol.box = v.s;
    vol.out = el("div", "outbtn", v.s);
    bindPress(vol.out, "outbtn", toggleOutMenu, null);
    vol.rail = el("div", "rail", v.body);
    vol.fill = el("div", "fill", vol.rail);
    vol.knob = el("div", "knob", vol.rail);
    v.foot.innerHTML = '<span>0</span><span class="v" id="volv" style="position:absolute;left:50%;margin-left:-10px">–</span><span style="position:absolute;right:0">100</span>';
    vol.w = volW;
    bindSlider(v.body);
    x += volW + gap; vsep(x); x += gap;
    // Multimedia
    var md = sec(x, 272, "Multimedia");
    key(md.body, 0, "prev", function () { xhr("POST", "/api/media/previous"); });
    key(md.body, 94, "playpause", function () { xhr("POST", "/api/media/play"); });
    key(md.body, 188, "next", function () { xhr("POST", "/api/media/next"); });
    x += 272 + gap;
    if (showClock) {
      vsep(x); x += gap;
      var c = sec(x, 200, "Czas");
      c.body.innerHTML = '<div class="big" id="bigclock"></div>';
      c.foot.innerHTML = '<span id="date"></span>';
    }
    tick();
    applyState();
  }

  function setVolUI(v) {
    if (!vol.fill || v === null || v === undefined) return;
    vol.fill.style.width = v + "%";
    vol.knob.style.left = v + "%";
    var vv = $("volv"); if (vv) vv.innerHTML = v;
  }

  function bindSlider(area) {
    function pos(e) {
      var t = e.touches ? e.touches[0] : e;
      var r = vol.rail.getBoundingClientRect();
      var v = Math.round((t.clientX - r.left) / r.width * 100);
      return Math.max(0, Math.min(100, v));
    }
    function send(v) {
      vol.last = v;
      if (vol.sendT) return;
      vol.sendT = setTimeout(function () {
        vol.sendT = null;
        xhr("POST", "/api/volume", { value: vol.last });
      }, 120);
    }
    function start(e) { e.preventDefault(); dragging = true; var v = pos(e); setVolUI(v); send(v); }
    function move(e) { if (!dragging) return; e.preventDefault(); var v = pos(e); setVolUI(v); send(v); }
    function end() { if (!dragging) return; dragging = false; setTimeout(pollState, 400); }
    if (isTouch) {
      area.addEventListener("touchstart", start, false);
      area.addEventListener("touchmove", move, false);
      area.addEventListener("touchend", end, false);
    } else {
      area.addEventListener("mousedown", start, false);
      document.addEventListener("mousemove", move, false);
      document.addEventListener("mouseup", end, false);
    }
  }

  /* ---------- wyjście dźwięku ---------- */
  function outIcon(o) {
    if (/headphone|słuchawk|airpods/i.test(o.uid + " " + o.name) || o.kind === "bluetooth") return "headphones";
    if (o.kind === "display") return "screen";
    if (o.kind === "virtual" || o.kind === "aggregate") return "layers";
    return "volume";
  }
  function currentOutput() {
    var l = state.outputs || [];
    for (var i = 0; i < l.length; i++) if (l[i].current) return l[i];
    return null;
  }
  /* Przebudowa tylko przy zmianie nazwy - podmiana węzła pod palcem gubi touchend na iOS. */
  function renderOutBtn() {
    if (!vol.out) return;
    var o = currentOutput(), name = o ? o.name : "Wyjście";
    if (name === vol.outName) return;
    vol.outName = name;
    vol.out.innerHTML = o ? deckIcon(outIcon(o)) : "";
    text(el("span", "nm", vol.out), name);
    text(el("span", "ar", vol.out), "▾");
  }
  function closeOutMenu() {
    if (!outMenu) return;
    outMenu.parentNode.removeChild(outMenu);
    outMenu = null;
  }
  function toggleOutMenu() {
    if (outMenu) { closeOutMenu(); return; }
    var l = state.outputs || [];
    outMenu = el("div", "outmenu", document.body);
    var r = vol.box.getBoundingClientRect();
    outMenu.style.left = Math.max(12, Math.min(r.left, window.innerWidth - 332)) + "px";
    text(el("div", "hd", outMenu), "Wyjście dźwięku");
    if (!l.length) text(el("div", "empty", outMenu), "Brak listy urządzeń z Maca");
    for (var i = 0; i < l.length; i++) addOutItem(l[i]);
  }
  function addOutItem(o) {
    var cls = "it" + (o.current ? " cur" : "");
    var it = el("div", cls, outMenu);
    el("span", "ci", it).innerHTML = deckIcon(outIcon(o), o.current ? "#fff" : null);
    text(el("span", "nm", it), o.name);
    bindPress(it, cls, function () { chooseOutput(o); }, null);
  }
  function chooseOutput(o) {
    closeOutMenu();
    if (o.current) return;
    xhr("POST", "/api/output", { uid: o.uid }, function (status, data) {
      if (status === 200 && data && data.ok) showStatus("Wyjście: " + o.name);
      else showStatus(status === 0 ? "Brak połączenia z Makiem" : ((data && data.error) || ("Błąd " + status)));
      // Głośność nowego urządzenia ustala się chwilę po przełączeniu.
      setTimeout(pollState, 500);
    });
  }
  /* Dotyk poza menu tylko je zamyka (faza capture, żeby nie nacisnąć kafla pod spodem). */
  document.addEventListener(isTouch ? "touchstart" : "mousedown", function (e) {
    if (!outMenu || outMenu.contains(e.target) || (vol.out && vol.out.contains(e.target))) return;
    e.stopPropagation(); e.preventDefault();
    closeOutMenu();
  }, true);

  /* ---------- stan z Maca ---------- */
  function applyState() {
    $("link").className = "dot " + (state.ok ? "ok" : (state.ok === false ? "bad" : ""));
    for (var id in tileEls) {
      var o = tileEls[id];
      var on = o.b.app && state.running && state.running[o.b.app];
      o.led.className = "led" + (on ? " on" : "");
      if (on && o.b.color) { o.led.style.background = o.b.color; o.led.style.boxShadow = "0 0 8px " + o.b.color; }
      else { o.led.style.background = ""; o.led.style.boxShadow = ""; }
    }
    if (vol.muteKey) {
      vol.muteKey.getElementsByTagName("span")[0].className = "led" + (state.muted ? " red" : "");
      vol.muteFoot.innerHTML = state.muted ? '<span style="color:#ff3b30">WYCISZONY</span>' : "";
      vol.box.className = "sec" + (state.muted ? " muted" : "");
    }
    if (!dragging && state.volume !== undefined) setVolUI(state.volume);
    renderOutBtn();
  }

  // Wyłączony Mac nie odrzuca połączeń, tylko milczy - bez krótkiego limitu każde zapytanie wisiałoby 35 s.
  var POLL_MS = 2500, POLL_OFFLINE_MS = 10000, POLL_TIMEOUT_MS = 4000, OFFLINE_AFTER = 3;
  var pollBusy = false, pollFails = 0, offline = false, pollTimer;

  function pollState() {
    if (pollBusy) return;
    pollBusy = true;
    xhr("GET", "/api/state", null, function (status, data) {
      pollBusy = false;
      if (status === 200 && data) {
        pollFails = 0;
        setOffline(false);
        if (!arranging && state.rev && data.rev && data.rev !== state.rev) { state = data; state.ok = true; load(); return; }
        state = data; state.ok = true;
      }
      else {
        state.ok = false;
        // Status 0 = brak odpowiedzi (sieć/limit czasu); 401 itp. znaczy, że Mac jest pod tym adresem.
        if (++pollFails >= OFFLINE_AFTER) {
          if (status === 0) tryOtherAddress(function () { setOffline(true); });
          else setOffline(true);
        }
      }
      applyState();
    }, POLL_TIMEOUT_MS);
  }

  function pollLoop() {
    pollState();
    pollTimer = setTimeout(pollLoop, offline ? POLL_OFFLINE_MS : POLL_MS);
  }

  /* ---------- zapasowe adresy Maca (Wi-Fi / Ethernet / nazwa .local) ----------
     Serwer podaje swoje adresy w /api/config; pamiętamy je (także dawne), a gdy bieżący milknie,
     sprawdzamy pozostałe obrazkiem /ping.gif (nie wymaga tokenu) i przechodzimy na pierwszy żywy. */
  var PROBE_TIMEOUT_MS = 2000, SWITCH_GUARD_MS = 30000, MAX_ADDRS = 8;
  var switchedAt = parseInt((location.search.match(/[?&]sw=(\d+)/) || [])[1] || "0", 10) || 0;
  var probing = false;
  function knownAddrs() {
    try {
      var list = JSON.parse(localStorage.getItem("deckAddrs") || "[]");
      return list instanceof Array ? list : [];
    } catch (e) { return []; }
  }
  function rememberAddrs(more) {
    if (!(more instanceof Array)) return;
    var list = knownAddrs(), i;
    for (i = 0; i < more.length; i++) {
      if (typeof more[i] === "string" && /^[A-Za-z0-9.\-]+$/.test(more[i]) && list.indexOf(more[i]) < 0) list.unshift(more[i]);
    }
    try { localStorage.setItem("deckAddrs", JSON.stringify(list.slice(0, MAX_ADDRS))); } catch (e) {}
  }
  rememberAddrs(decodeURIComponent((location.search.match(/[?&]addrs=([^&]+)/) || [])[1] || "").split(","));

  function probeAddr(host, cb) {
    var img = new Image(), done = false;
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(t);
      img.onload = img.onerror = null;
      cb(ok);
    }
    var t = setTimeout(function () { finish(false); }, PROBE_TIMEOUT_MS);
    img.onload = function () { finish(true); };
    img.onerror = function () { finish(false); };
    img.src = "http://" + host + ":" + (location.port || "80") + "/ping.gif?_=" + new Date().getTime();
  }

  // Wywołuje none(), gdy żaden inny adres nie odpowiada; w przeciwnym razie przeładowuje stronę na nowy adres.
  function tryOtherAddress(none) {
    if (probing) return;
    if (new Date().getTime() - switchedAt < SWITCH_GUARD_MS) return none();
    var list = knownAddrs(), i = 0;
    probing = true;
    function next() {
      while (i < list.length && list[i] === location.hostname) i++;
      if (i >= list.length) { probing = false; return none(); }
      var host = list[i++];
      probeAddr(host, function (ok) {
        if (!ok) return next();
        var url = "http://" + host + ":" + (location.port || "80") + "/?token=" + encodeURIComponent(token) +
          "&page=" + current + "&sw=" + new Date().getTime() + "&addrs=" + encodeURIComponent(list.join(","));
        window.location.href = url;
      });
    }
    next();
  }

  /* ---------- Mac wyłączony: czarny ekran, iPad usypia się sam ---------- */
  var sleepEl = $("sleep");
  function setOffline(on) {
    if (on === offline) return;
    offline = on;
    sleepEl.style.display = on ? "block" : "none";
    if (on) closeOutMenu();
    updateAwake();
  }
  // Dotknięcie czarnego ekranu = spróbuj połączyć się od razu.
  sleepEl.addEventListener(isTouch ? "touchstart" : "mousedown", function (e) {
    e.preventDefault();
    clearTimeout(pollTimer);
    pollLoop();
  }, false);

  /* ---------- keep-awake (iOS < 10, jak NoSleep.js) ----------
     Odtwarzane wideo z ścieżką audio blokuje Autoblokadę. Bez atrybutu loop (WebKit nie blokuje uśpienia
     dla zapętlonych mediów) - zamiast tego cofanie na początek. iOS 9 wymaga gestu przy pierwszym play(),
     potem play() działa też z kodu. Gdy Mac milczy - pauza, żeby iPad mógł się uśpić. */
  var awakeVideo = $("awake"), AWAKE_REWIND_AT = 1.5;
  awakeVideo.muted = true;
  function wantAwake() { return !!cfg && cfg.keepAwake !== false && !offline && !document.hidden; }
  function updateAwake() {
    if (!wantAwake()) { if (!awakeVideo.paused) awakeVideo.pause(); return; }
    if (!awakeVideo.paused) return;
    var p = awakeVideo.play();
    if (p && p.catch) p.catch(function () { /* brak gestu - ponowi następne dotknięcie */ });
  }
  awakeVideo.addEventListener("timeupdate", function () {
    if (awakeVideo.currentTime > AWAKE_REWIND_AT) awakeVideo.currentTime = 0;
  }, false);
  awakeVideo.addEventListener("ended", function () { awakeVideo.currentTime = 0; updateAwake(); }, false);
  // Faza capture: działa przy każdym dotknięciu panelu, także gdy kafel zatrzymuje propagację.
  document.addEventListener(isTouch ? "touchend" : "click", updateAwake, true);

  /* ---------- start ---------- */
  function render() {
    if (current >= pages.length) current = 0;
    renderTabs();
    renderGrid();
    renderStrip();
  }

  function load() {
    xhr("GET", "/api/config", null, function (status, data) {
      if (status !== 200 || !data) {
        grid.innerHTML = '<div class="err-msg">Nie mogę połączyć się z Makiem (' + status + '). Ponawiam…</div>';
        state.ok = false; applyState();
        setTimeout(load, 3000);
        return;
      }
      cfg = data;
      rememberAddrs(data.addresses);
      cfg.strip = data.strip !== false;
      document.title = data.title || "Deck";
      pages = data.pages || [];
      render();
      updateAwake();
      pollState();
    });
  }

  document.addEventListener("touchmove", function (e) { e.preventDefault(); }, false);
  window.addEventListener("resize", function () { setTimeout(function () { if (cfg) render(); }, 200); }, false);
  window.addEventListener("orientationchange", function () { setTimeout(function () { if (cfg) render(); }, 300); }, false);
  document.addEventListener("visibilitychange", function () { updateAwake(); if (!document.hidden && !arranging) load(); }, false);
  setInterval(tick, 10000);
  tick();
  load();
  pollLoop();
})();
