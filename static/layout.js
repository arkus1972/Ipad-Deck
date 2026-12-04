/* iPad Deck - wspólna geometria kafli: panel (app.js) i podgląd w edytorze (edit.js).
   Jeden kod = podgląd wygląda dokładnie jak panel. Celowo ES5 (iOS 9). */
var DeckLayout = (function () {
  // Siatka panelu (musi zgadzać się z #grid i #strip w style.css).
  var GRID_SIDE = 20, GRID_TOP = 64, STRIP_H = 176, NO_STRIP_H = 12, CELL_PAD = 8;
  // Ikona: 46 px × skala (config "iconSize": kafel > strona > globalnie).
  var ICON_BASE = 46, ICON_MIN = 20, MIN_SCALE = 0.6, MAX_SCALE = 4;
  // Wnętrze kafla: numer kończy się ~27 px od góry, napis zaczyna ~33 px od dołu (tile.css).
  var NUM_BOTTOM = 27, LABEL_TOP = 33, GAP = 6, EDGE = 10, LEFT = 16, LIFT = 7;

  function grid(vw, vh, strip, page) {
    var n = page.buttons.length, cols = page.columns || 5;
    var rows = Math.max(page.rows || 1, Math.ceil(n / cols) || 1);
    var W = vw - 2 * GRID_SIDE, H = vh - GRID_TOP - (strip ? STRIP_H : NO_STRIP_H);
    var cw = W / cols, ch = Math.min(H / rows, cw * 1.05);
    return { cols: cols, rows: rows, W: W, H: H, cw: cw, ch: ch, offY: Math.max(0, (H - ch * rows) / 2) };
  }

  function cellPos(i, g) {
    return { left: Math.round((i % g.cols) * g.cw), top: Math.round(g.offY + Math.floor(i / g.cols) * g.ch) };
  }

  function scale(cfg, page, b) {
    var s = parseFloat(b.iconSize) || parseFloat(page.iconSize) || parseFloat(cfg.iconSize) || 1;
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
  }

  /* Czarno-białe ikony: pierwsza ustawiona wartość z kafla, strony, całości. */
  function mono(cfg, page, b) {
    if (typeof b.iconMono === "boolean") return b.iconMono;
    if (typeof page.iconMono === "boolean") return page.iconMono;
    return !!cfg.iconMono;
  }

  /* Pudełko ikony we wnętrzu kafla tw × th. Nigdy nie wychodzi poza kafel i nie zachodzi
     na numer ani napis (6 px odstępu); bez nich zostaje 10 px marginesu. Ikona szersza
     niż pół kafla jest wyśrodkowana, mniejsze zostają przy lewej krawędzi jak dotąd. */
  function iconBox(sc, tw, th, showNum, showLabel) {
    var topMin = showNum ? NUM_BOTTOM + GAP : EDGE;
    var botMin = showLabel ? LABEL_TOP + GAP : EDGE;
    var s = Math.round(Math.max(ICON_MIN, Math.min(ICON_BASE * sc, tw - 2 * EDGE, th - topMin - botMin)));
    var top = Math.max(topMin, Math.min(th - botMin - s, Math.round(th / 2 - s / 2 - LIFT)));
    return { size: s, top: top, left: s > tw / 2 ? Math.round((tw - s) / 2) : LEFT };
  }

  /* Host strony z kafla "open" (panel dostaje b.site z serwera, edytor liczy z b.action). */
  var BARE_DOMAIN = /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i;
  function siteHost(b) {
    if (b.site) return b.site;
    var a = b.action;
    if (!a || a.type !== "open" || !a.value) return null;
    var v = String(a.value).replace(/^\s+|\s+$/g, "");
    var m = v.match(/^https?:\/\/([^\/?#:]+)/i) || v.match(/^([^\/?#:\s]+)(?:[\/?#]|$)/);
    var h = m ? m[1].toLowerCase() : "";
    return BARE_DOMAIN.test(h) && !/\.app$/.test(h) ? h : null;
  }

  function iconHTML(b, url) {
    var site = !b.app && (b.icon === "site" || b.icon === "app" || !b.icon) ? siteHost(b) : null;
    if (site) return '<img data-fb="globe" src="' + url("siteicon/" + encodeURIComponent(site) + ".png") + '">';
    if (b.icon === "site") return deckIcon("globe", b.accent ? "#ff6a1a" : "#e9e6df");
    var src = b.app ? url("appicon/" + encodeURIComponent(b.app) + ".png") : "";
    if (b.icon === "app" && b.app) return '<img src="' + src + '">';
    var color = b.accent ? "#ff6a1a" : "#e9e6df";
    var svg = b.icon ? deckIcon(b.icon, color) : null;
    if (svg) return svg;
    if (b.icon) return '<span class="txt"></span>';
    if (b.app) return '<img src="' + src + '">';
    return deckIcon("app", color);
  }

  function mk(tag, cls, parent) {
    var e = document.createElement(tag);
    e.className = cls;
    parent.appendChild(e);
    return e;
  }
  function numText(i) { return (i < 9 ? "0" : "") + (i + 1); }

  /* Największa skala ikony, która na tej siatce jeszcze coś zmienia (kafel z numerem i napisem) -
     powyżej iconBox i tak przycina ikonę do rozmiaru kafla. */
  function maxVisibleScale(g, cfg) {
    var tw = g.cw - 2 * CELL_PAD, th = g.ch - 2 * CELL_PAD;
    var topMin = cfg.hideNumbers ? EDGE : NUM_BOTTOM + GAP;
    return Math.min(MAX_SCALE, Math.min(tw - 2 * EDGE, th - topMin - LABEL_TOP - GAP) / ICON_BASE);
  }

  /* Buduje kafel w komórce: numer, dioda, ikona, napis. url(ścieżka) dokleja token. */
  function buildTile(cell, b, idx, g, cfg, page, url) {
    var base = "tile" + (b.accent ? " accent" : "");
    var t = mk("div", base, cell);
    var num = mk("span", "n", t);
    num.innerHTML = numText(idx);
    if (cfg.hideNumbers) num.style.display = "none";
    var led = mk("span", "led", t);
    var showLabel = !!b.label && !b.hideLabel;
    var box = iconBox(scale(cfg, page, b), g.cw - 2 * CELL_PAD, g.ch - 2 * CELL_PAD, !cfg.hideNumbers, showLabel);
    var ic = mk("div", mono(cfg, page, b) ? "ic mono" : "ic", t), s = box.size;
    ic.style.width = s + "px"; ic.style.height = s + "px";
    ic.style.left = box.left + "px"; ic.style.top = box.top + "px";
    ic.style.fontSize = Math.round(s * 0.87) + "px"; ic.style.lineHeight = s + "px";
    ic.innerHTML = iconHTML(b, url);
    var tx = ic.getElementsByClassName("txt")[0];
    if (tx) tx.appendChild(document.createTextNode(b.icon));
    var img = ic.getElementsByTagName("img")[0];
    if (img) img.onerror = function () { this.parentNode.innerHTML = deckIcon(this.getAttribute("data-fb") || "app"); };
    if (showLabel) mk("span", "lb", t).appendChild(document.createTextNode(b.label));
    return { tile: t, base: base, num: num, led: led };
  }

  return { grid: grid, cellPos: cellPos, buildTile: buildTile, numText: numText, maxVisibleScale: maxVisibleScale, MAX_SCALE: MAX_SCALE };
})();
