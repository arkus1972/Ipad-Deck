/* Edytor kafli iPad Deck. ES5 - działa też na starym iPadzie. */
(function () {
  var cfg = null, page = 0, sel = -1, dirty = false, apps = [], shortcuts = [], outputs = [];
  // Token z adresu; zapamiętany, żeby panel działał też po otwarciu bez ?token= (np. z ekranu początkowego).
  var token = (location.search.match(/[?&]token=([^&]+)/) || [])[1] || "";
  try {
    if (token) localStorage.setItem("deckToken", token);
    else token = localStorage.getItem("deckToken") || "";
  } catch (e) { /* tryb prywatny Safari na iOS 9 blokuje localStorage - zostaje token z adresu */ }
  var $ = function (id) { return document.getElementById(id); };
  if (token) $("back").href = "./?token=" + token;
  // Przezroczysty pasek statusu w trybie pełnoekranowym zasłania górę strony.
  if (window.navigator.standalone) document.body.style.paddingTop = "20px";
  // Pełny ekran (aplikacja z ekranu początkowego, iOS) przetrwa tylko nawigację z JS - zwykły link otwiera Safari.
  $("back").onclick = function (e) {
    e.preventDefault();
    if (dirty && !confirm("Masz niezapisane zmiany. Wrócić do panelu bez zapisu?")) return;
    dirty = false;
    window.location.href = this.href;
  };

  var TYPES = [
    ["app", "Otwórz aplikację", "Nazwa aplikacji, np. Safari."],
    ["shortcut", "Uruchom skrót (aplikacja Skróty)", "Nazwa skrótu dokładnie jak w aplikacji Skróty na Macu."],
    ["keys", "Skrót klawiszowy", "Np. cmd+shift+4, ctrl+up, f13. Modyfikatory: cmd, shift, alt, ctrl."],
    ["open", "Otwórz stronę, plik lub folder", "Adres https://… albo ścieżka, np. ~/Downloads."],
    ["applescript", "AppleScript", "Dowolny skrypt AppleScript."],
    ["shell", "Polecenie terminala", "Uruchamiane w zsh, np. pmset displaysleepnow."],
    ["media", "Multimedia", "play, next albo previous."],
    ["volume", "Głośność", "+10, -10, liczba 0–100, mute albo unmute."],
    ["output", "Wyjście dźwięku", "Urządzenie jak w menu Dźwięk na Macu, np. Słuchawki zewnętrzne."]
  ];
  var HOLDS = [["", "Nic"], ["quit", "Zamknij aplikację"], ["hide", "Ukryj aplikację"]];

  function q(url) { return url + (token ? (url.indexOf("?") < 0 ? "?" : "&") + "token=" + token : ""); }
  function xhr(method, url, body, cb) {
    var r = new XMLHttpRequest();
    r.open(method, q(url), true);
    r.timeout = 20000;  // bez limitu zawieszone połączenie (np. iPad wybudzony ze snu) nigdy nie kończy zapisu
    r.setRequestHeader("Content-Type", "application/json");
    r.onreadystatechange = function () {
      if (r.readyState !== 4) return;
      var d = null; try { d = JSON.parse(r.responseText); } catch (e) {}
      cb(r.status, d);
    };
    r.send(body ? JSON.stringify(body) : null);
  }
  // Błąd zostaje dłużej, żeby dało się go przeczytać; dotknięcie komunikatu go chowa.
  var MSG_MS = 2500, MSG_ERR_MS = 10000;
  function msg(t, bad) {
    var m = $("msg"); m.innerHTML = ""; m.appendChild(document.createTextNode(t));
    m.style.color = bad ? "#ff6b61" : "#4cd964"; m.style.display = "block";
    m.onclick = function () { m.style.display = "none"; };
    clearTimeout(msg.t); msg.t = setTimeout(function () { m.style.display = "none"; }, bad ? MSG_ERR_MS : MSG_MS);
  }
  function saveError(s, d) {
    if (s === 0) return "Nie udało się zapisać: brak połączenia z Makiem (serwer nie odpowiada).";
    if (s === 401) return "Nie udało się zapisać (401): brak lub zły token. Otwórz panel adresem z ?token=… i wejdź do edytora jeszcze raz.";
    return "Nie udało się zapisać (" + s + "): " + ((d && (d.error || d.output)) || "nieznany błąd serwera");
  }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }
  function touch() { dirty = true; $("save").innerHTML = "Zapisz *"; }
  function P() { return cfg.pages[page]; }

  /* Podgląd odwzorowuje panel na iPadzie mini w poziomie. */
  var PANEL_W = 1024, PANEL_H = 768, prevGeom = null;
  function pct(v) { return Math.round(v * 100); }

  /* ---------- lewa strona: strony i podgląd ---------- */
  function renderTabs() {
    var t = $("tabs"); t.innerHTML = "";
    for (var i = 0; i < cfg.pages.length; i++) {
      var s = document.createElement("span");
      s.className = i === page ? "active" : "";
      s.appendChild(document.createTextNode(cfg.pages[i].name || ("Strona " + (i + 1))));
      s.setAttribute("data-i", i);
      s.onclick = function () { page = +this.getAttribute("data-i"); sel = -1; renderAll(); };
      t.appendChild(s);
    }
  }
  /* Kafle budowane tym samym kodem co na panelu (layout.js), w rzeczywistym rozmiarze. */
  function renderPreview() {
    var p = P(), box = $("prev"); box.innerHTML = "";
    var g = DeckLayout.grid(PANEL_W, PANEL_H, cfg.strip !== false, p);
    prevGeom = g;
    for (var i = 0; i <= p.buttons.length; i++) {
      var c = document.createElement("div");
      c.className = "cell";
      c.style.width = Math.round(g.cw) + "px";
      c.style.height = Math.round(g.ch) + "px";
      box.appendChild(c);
      if (i === p.buttons.length) {
        var add = document.createElement("div");
        add.className = "addt"; add.style.lineHeight = Math.round(g.ch - 20) + "px";
        add.appendChild(document.createTextNode("+"));
        c.appendChild(add);
        c.onclick = addTile;
      } else {
        var tl = DeckLayout.buildTile(c, p.buttons[i], i, g, cfg, p, q);
        if (i === sel) tl.tile.className += " sel";
        c.setAttribute("data-i", i);
        c.onclick = function () { if (suppressClick) return; sel = +this.getAttribute("data-i"); renderAll(); };
        bindDrag(c);
      }
    }
    placePrev();
    fitPreview();
    $("pname").value = p.name || "";
    var pc = $("pcols"); pc.innerHTML = "";
    var opts = [[3, 2], [4, 2], [4, 3], [5, 2], [5, 3], [6, 3]];
    for (var k = 0; k < opts.length; k++) {
      var o = document.createElement("option");
      o.value = opts[k][0] + "x" + opts[k][1];
      o.text = "Układ " + opts[k][0] + " × " + opts[k][1];
      if ((p.columns || 5) === opts[k][0] && (p.rows || 2) === opts[k][1]) o.selected = true;
      pc.appendChild(o);
    }
    $("strip").checked = cfg.strip !== false;
    $("hidenum").checked = !!cfg.hideNumbers;
    $("keepawake").checked = cfg.keepAwake !== false;
    $("dtquit").checked = cfg.doubleTapQuit !== false;
    showSizes();
  }

  /* Pozycje wg kolejności węzłów w DOM (po przeciągnięciu też), jak place() na panelu. */
  function placePrev() {
    var kids = $("prev").childNodes, g = prevGeom, rows = g.rows;
    for (var i = 0; i < kids.length; i++) {
      var pos = DeckLayout.cellPos(i, g);
      kids[i].style.left = pos.left + "px"; kids[i].style.top = pos.top + "px";
      var num = kids[i].getElementsByClassName("n")[0];
      if (num) num.innerHTML = DeckLayout.numText(i);
      rows = Math.max(rows, Math.floor(i / g.cols) + 1);
    }
    $("prev").style.width = g.W + "px";
    $("prev").style.height = Math.max(g.H, g.offY + rows * g.ch) + "px";
  }
  /* 1:1 gdy okno ma co najmniej 1024 px, inaczej proporcjonalnie mniejszy. */
  function fitPreview() {
    var frame = $("pvframe"), pv = $("prev");
    var fw = PANEL_W, fh = pv.offsetHeight + 24;
    var k = Math.min(1, $("pvwrap").clientWidth / fw);
    frame.style.width = fw + "px";
    frame.style.webkitTransform = frame.style.transform = "scale(" + k + ")";
    $("pvbox").style.width = Math.floor(fw * k) + "px";
    $("pvbox").style.height = Math.ceil(fh * k) + "px";
    $("pvscale").innerHTML = "";
    $("pvscale").appendChild(document.createTextNode("Podgląd " + pct(k) + "% · iPad " + PANEL_W + " × " + PANEL_H));
  }
  function showSizes() {
    var g = parseFloat(cfg.iconSize) || 1, p = parseFloat(P().iconSize);
    $("gsize").value = pct(g); $("gsize-v").innerHTML = pct(g) + "%";
    $("psize").value = pct(p || g);
    $("psize-v").innerHTML = p ? pct(p) + "%" : "domyślny (" + pct(g) + "%)";
    $("psize-def").checked = !p;
    var cap = pct(DeckLayout.maxVisibleScale(DeckLayout.grid(PANEL_W, PANEL_H, cfg.strip !== false, P()), cfg));
    var cs = $("size-cap"); cs.innerHTML = "";
    cs.appendChild(document.createTextNode("Przy układzie tej strony ikona z napisem rośnie najwyżej do ok. " + cap +
      "% - powyżej nic się już nie zmieni (ukrycie napisu lub numerów daje więcej miejsca)." +
      (p ? " Ta strona ma własny rozmiar, więc suwak „wszystkie strony” jej nie zmienia." : "")));
    $("gmono").checked = !!cfg.iconMono;
    $("pmono").value = monoVal(P().iconMono);
  }
  function monoVal(v) { return v === true ? "1" : (v === false ? "0" : ""); }
  function setMono(o, v) { if (v) o.iconMono = v === "1"; else delete o.iconMono; }

  /* ---------- przeciąganie kafli: przytrzymaj, potem przesuń ---------- */
  var HOLD_MS = 400, SLOP_PX = 10, suppressClick = false;

  function previewTiles() {
    var out = [], kids = $("prev").childNodes;
    for (var i = 0; i < kids.length; i++) if (kids[i].getAttribute("data-i") !== null) out.push(kids[i]);
    return out;
  }
  function tileAt(x, y) {
    var n = document.elementFromPoint(x, y);
    while (n && n !== document.body) {
      if (n.parentNode === $("prev") && n.getAttribute("data-i") !== null) return n;
      n = n.parentNode;
    }
    return null;
  }
  // Nowa kolejność = kolejność węzłów w DOM; przesuwamy węzły, nie renderujemy,
  // bo usunięcie dotykanego elementu przerywa zdarzenia touchmove na iOS.
  function applyDomOrder(dragged) {
    var old = P().buttons, kids = previewTiles(), nb = [];
    for (var i = 0; i < kids.length; i++) {
      nb.push(old[+kids[i].getAttribute("data-i")]);
      if (kids[i] === dragged) sel = i;
    }
    var changed = false;
    for (var j = 0; j < nb.length; j++) if (nb[j] !== old[j]) changed = true;
    if (changed) { P().buttons = nb; touch(); }
    renderAll();
  }

  function bindDrag(node) {
    var timer = null, sx = 0, sy = 0, dragging = false;
    function point(e) { return e.touches ? e.touches[0] : e; }
    function start(e) {
      if (e.touches ? e.touches.length !== 1 : e.button !== 0) return;
      var p = point(e); sx = p.clientX; sy = p.clientY;
      timer = setTimeout(function () {
        dragging = true;
        node.className = "cell lift";
        if (navigator.vibrate) navigator.vibrate(15);
      }, HOLD_MS);
      if (!e.touches) {
        document.addEventListener("mousemove", move, false);
        document.addEventListener("mouseup", end, false);
      }
    }
    function move(e) {
      var p = point(e);
      if (!dragging) {
        if (Math.abs(p.clientX - sx) > SLOP_PX || Math.abs(p.clientY - sy) > SLOP_PX) clearTimeout(timer);
        return;
      }
      e.preventDefault();
      var over = tileAt(p.clientX, p.clientY);
      if (!over || over === node) return;
      var kids = previewTiles(), box = $("prev");
      if (kids.indexOf(over) > kids.indexOf(node)) box.insertBefore(node, over.nextSibling);
      else box.insertBefore(node, over);
      placePrev();
    }
    function end(e) {
      clearTimeout(timer);
      if (!e.touches) {
        document.removeEventListener("mousemove", move, false);
        document.removeEventListener("mouseup", end, false);
      }
      if (!dragging) return;
      dragging = false;
      e.preventDefault();
      // Po puszczeniu przeglądarka wysyła jeszcze "click" - nie traktuj go jak wyboru kafla.
      suppressClick = true;
      setTimeout(function () { suppressClick = false; }, 50);
      applyDomOrder(node);
    }
    node.addEventListener("touchstart", start, false);
    node.addEventListener("touchmove", move, false);
    node.addEventListener("touchend", end, false);
    node.addEventListener("touchcancel", end, false);
    node.addEventListener("mousedown", start, false);
  }

  /* ---------- prawa strona: formularz kafla ---------- */
  function field(label, html) { return '<span class="cap">' + label + '</span>' + html; }
  function curType(b) { return b.actions ? "macro" : (b.action && b.action.type) || "app"; }

  function renderForm() {
    var f = $("form");
    if (sel < 0 || !P().buttons[sel]) {
      f.innerHTML = '<span class="cap">Kafel</span><p class="hint">Kliknij kafel, żeby go edytować, albo „+”, żeby dodać nowy. Przytrzymaj kafel i przesuń palcem, żeby zmienić kolejność.</p>';
      return;
    }
    var b = P().buttons[sel], t = curType(b), h = "";
    h += field("Napis", '<input type="text" id="f-label" value="' + esc(b.label) + '" maxlength="18">');
    if (t === "macro") {
      h += field("Działanie", '<p class="hint">To makro (kilka akcji po kolei). Akcje zmienisz w pliku config.json; tutaj możesz zmienić napis, ikonę i wyróżnienie.</p>');
    } else {
      var so = "";
      for (var i = 0; i < TYPES.length; i++) so += '<option value="' + TYPES[i][0] + '"' + (TYPES[i][0] === t ? " selected" : "") + ">" + TYPES[i][1] + "</option>";
      h += field("Co ma robić", '<select id="f-type">' + so + "</select>");
      var val = (b.action && b.action.value) || "";
      var input = (t === "applescript" || t === "shell")
        ? '<textarea id="f-value">' + esc(val) + "</textarea>"
        : '<input type="text" id="f-value" value="' + esc(val) + '"' + (t === "app" ? ' list="dl-app"' : t === "shortcut" ? ' list="dl-shortcut"' : "") + ">";
      var pick = "";
      var list = t === "app" ? apps : t === "shortcut" ? shortcuts : t === "output" ? outputs : null;
      if (list && list.length) {
        pick = '<select id="f-pick" style="margin-top:6px"><option value="">— wybierz z listy (' + list.length + ') —</option>';
        for (var j = 0; j < list.length; j++) pick += '<option' + (list[j] === val ? " selected" : "") + ">" + esc(list[j]) + "</option>";
        pick += "</select>";
      }
      var hint = ""; for (var k = 0; k < TYPES.length; k++) if (TYPES[k][0] === t) hint = TYPES[k][2];
      h += field("Wartość", input + pick + '<div class="hint">' + hint + "</div>");
      if (t === "app") {
        var hv = (b.hold && b.hold.type) || "", ho = "";
        for (var m = 0; m < HOLDS.length; m++) ho += '<option value="' + HOLDS[m][0] + '"' + (HOLDS[m][0] === hv ? " selected" : "") + ">" + HOLDS[m][1] + "</option>";
        h += field("Akcja dodatkowa (obecnie nieużywana na panelu)", '<select id="f-hold">' + ho + "</select>");
      }
    }
    // ikony
    var ic = '<div id="icons"><span class="t' + (b.icon === "app" || (!b.icon && b.app) ? " sel" : "") + '" data-ic="app" title="Ikona aplikacji">APP</span>' +
      '<span class="t' + (b.icon === "site" ? " sel" : "") + '" data-ic="site" title="Ikona strony">WWW</span>';
    for (var name in DECK_ICONS) {
      if (name === "app") continue;
      ic += '<span data-ic="' + name + '" title="' + name + '"' + (b.icon === name ? ' class="sel"' : "") + ">" + deckIcon(name) + "</span>";
    }
    ic += "</div>";
    var custom = b.icon && b.icon !== "site" && !DECK_ICONS[b.icon] ? b.icon : "";
    h += field("Ikona", ic + '<input type="text" id="f-emoji" placeholder="…albo własny znak / emoji" value="' + esc(custom) + '" style="margin-top:4px">' +
      '<div class="hint">APP = prawdziwa ikona aplikacji z Maca. WWW = ikona strony (dla „Otwórz stronę”).</div>');
    var so2 = "", cur = b.iconSize ? String(b.iconSize) : "",
      SIZES = ["", "0.8", "1", "1.25", "1.5", "1.75", "2", "2.5", "3", "3.5", "4"];
    for (var si = 0; si < SIZES.length; si++) {
      so2 += '<option value="' + SIZES[si] + '"' + (SIZES[si] === cur ? " selected" : "") + ">" +
        (SIZES[si] ? pct(+SIZES[si]) + "%" : "Domyślny (jak strona)") + "</option>";
    }
    h += field("Rozmiar ikony", '<select id="f-isize">' + so2 + "</select>");
    var mv = monoVal(b.iconMono), MONO = [["", "Domyślne (jak strona)"], ["0", "Kolorowa"], ["1", "Czarno-biała"]], mo = "";
    for (var mi = 0; mi < MONO.length; mi++) {
      mo += '<option value="' + MONO[mi][0] + '"' + (MONO[mi][0] === mv ? " selected" : "") + ">" + MONO[mi][1] + "</option>";
    }
    h += field("Kolor ikony", '<select id="f-mono">' + mo + "</select>");
    h += '<label class="chk"><input type="checkbox" id="f-hidelabel"' + (b.hideLabel ? " checked" : "") + '>Ukryj napis (więcej miejsca na ikonę)</label>';
    h += '<label class="chk"><input type="checkbox" id="f-accent"' + (b.accent ? " checked" : "") + '>Wyróżniony (pomarańczowa obwódka)</label>';
    h += '<div class="actions"><button id="f-left">← Przesuń</button><button id="f-right">Przesuń →</button><button id="f-dup">Duplikuj</button>' +
      '<select id="f-move" style="width:auto;margin:0 6px 6px 0"><option value="">Przenieś na stronę…</option>';
    for (var pi = 0; pi < cfg.pages.length; pi++) if (pi !== page) h += '<option value="' + pi + '">' + esc(cfg.pages[pi].name || ("Strona " + (pi + 1))) + "</option>";
    h += '</select><button class="danger" id="f-del">Usuń kafel</button></div>';
    f.innerHTML = h;
    bindForm(b);
  }

  function bindForm(b) {
    $("f-label").oninput = function () { b.label = this.value; touch(); renderPreview(); };
    var ty = $("f-type");
    if (ty) ty.onchange = function () {
      var old = b.action || {};
      b.action = { type: this.value, value: old.value || "" };
      if (this.value !== "app") { delete b.hold; if (b.icon === "app") b.icon = "bolt"; delete b.app; }
      if (this.value === "open" && (!b.icon || b.icon === "bolt")) b.icon = "site";
      else { b.app = b.action.value; b.icon = "app"; }
      touch(); renderAll();
    };
    var v = $("f-value");
    if (v) v.oninput = function () { setValue(b, this.value, false); };
    var pk = $("f-pick");
    if (pk) pk.onchange = function () { if (this.value) { setValue(b, this.value, true); } };
    var hd = $("f-hold");
    if (hd) hd.onchange = function () {
      if (this.value) b.hold = { type: this.value, value: b.action.value }; else delete b.hold;
      touch();
    };
    var spans = $("icons").getElementsByTagName("span");
    for (var i = 0; i < spans.length; i++) spans[i].onclick = function () {
      b.icon = this.getAttribute("data-ic");
      if (b.icon === "app" && !b.app && b.action && b.action.type === "app") b.app = b.action.value;
      touch(); renderAll();
    };
    $("f-emoji").oninput = function () { if (this.value) { b.icon = this.value; touch(); renderPreview(); } };
    $("f-isize").onchange = function () {
      if (this.value) b.iconSize = +this.value; else delete b.iconSize;
      touch(); renderPreview();
    };
    $("f-mono").onchange = function () { setMono(b, this.value); touch(); renderPreview(); };
    $("f-hidelabel").onchange = function () {
      if (this.checked) b.hideLabel = true; else delete b.hideLabel;
      touch(); renderPreview();
    };
    $("f-accent").onchange = function () { b.accent = this.checked; if (!b.accent) delete b.accent; touch(); renderPreview(); };
    $("f-left").onclick = function () { move(-1); };
    $("f-right").onclick = function () { move(1); };
    $("f-dup").onclick = function () {
      var c = JSON.parse(JSON.stringify(b)); c.id = newId(c.label); P().buttons.splice(sel + 1, 0, c); sel++; touch(); renderAll();
    };
    $("f-move").onchange = function () {
      if (this.value === "") return;
      var to = +this.value; cfg.pages[to].buttons.push(P().buttons.splice(sel, 1)[0]); sel = -1; touch(); renderAll();
    };
    $("f-del").onclick = function () {
      if (!confirm("Usunąć kafel „" + (b.label || "") + "”?")) return;
      P().buttons.splice(sel, 1); sel = -1; touch(); renderAll();
    };
  }

  function setValue(b, val, rerender) {
    b.action = b.action || { type: "app" };
    b.action.value = val;
    if (b.action.type === "app") {
      b.app = val;
      if (b.hold) b.hold.value = val;
      if (!b.label || b.label === b._autoLabel) { b.label = val; b._autoLabel = val; }
    }
    touch();
    if (rerender) renderAll(); else renderPreview();
  }

  function move(d) {
    var a = P().buttons, j = sel + d;
    if (j < 0 || j >= a.length) return;
    var t = a[sel]; a[sel] = a[j]; a[j] = t; sel = j; touch(); renderAll();
  }
  function newId(label) {
    var base = String(label || "kafel").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "kafel", id = base, n = 2;
    var all = {};
    for (var i = 0; i < cfg.pages.length; i++) for (var j = 0; j < cfg.pages[i].buttons.length; j++) all[cfg.pages[i].buttons[j].id] = 1;
    while (all[id]) id = base + "-" + (n++);
    return id;
  }
  function addTile() {
    var b = { id: newId("nowy"), label: "Nowy", icon: "bolt", action: { type: "shortcut", value: "" } };
    P().buttons.push(b); sel = P().buttons.length - 1; touch(); renderAll();
  }

  function renderAll() { renderTabs(); renderPreview(); renderForm(); }

  /* ---------- strony ---------- */
  $("pname").oninput = function () { P().name = this.value; touch(); renderTabs(); };
  $("pcols").onchange = function () { var p = this.value.split("x"); P().columns = +p[0]; P().rows = +p[1]; touch(); showSizes(); renderPreview(); };
  $("padd").onclick = function () { cfg.pages.push({ name: "Strona " + (cfg.pages.length + 1), columns: 5, rows: 2, buttons: [] }); page = cfg.pages.length - 1; sel = -1; touch(); renderAll(); };
  $("pdel").onclick = function () {
    if (cfg.pages.length < 2) return msg("Musi zostać co najmniej jedna strona", true);
    if (!confirm("Usunąć stronę „" + (P().name || "") + "” razem z kaflami?")) return;
    cfg.pages.splice(page, 1); page = 0; sel = -1; touch(); renderAll();
  };
  $("pleft").onclick = function () { if (page > 0) { var t = cfg.pages[page]; cfg.pages[page] = cfg.pages[page - 1]; cfg.pages[page - 1] = t; page--; touch(); renderAll(); } };
  $("pright").onclick = function () { if (page < cfg.pages.length - 1) { var t = cfg.pages[page]; cfg.pages[page] = cfg.pages[page + 1]; cfg.pages[page + 1] = t; page++; touch(); renderAll(); } };
  $("strip").onchange = function () { cfg.strip = this.checked; touch(); showSizes(); renderPreview(); };
  $("dtquit").onchange = function () {
    if (this.checked) delete cfg.doubleTapQuit; else cfg.doubleTapQuit = false;
    touch();
  };
  $("keepawake").onchange = function () {
    if (this.checked) delete cfg.keepAwake; else cfg.keepAwake = false;
    touch();
  };
  $("gmono").onchange = function () {
    if (this.checked) cfg.iconMono = true; else delete cfg.iconMono;
    touch(); renderPreview();
  };
  $("pmono").onchange = function () { setMono(P(), this.value); touch(); renderPreview(); };
  $("hidenum").onchange = function () {
    if (this.checked) cfg.hideNumbers = true; else delete cfg.hideNumbers;
    touch(); showSizes(); renderPreview();
  };
  window.addEventListener("resize", function () { if (cfg) fitPreview(); }, false);
  // showSizes() po każdej zmianie: opisy suwaków i „Domyślny” muszą odpowiadać temu, co trafi do zapisu.
  $("gsize").oninput = $("gsize").onchange = function () {
    cfg.iconSize = +this.value / 100;
    if (cfg.iconSize === 1) delete cfg.iconSize;
    touch(); showSizes(); renderPreview();
  };
  $("psize").oninput = $("psize").onchange = function () { P().iconSize = +this.value / 100; touch(); showSizes(); renderPreview(); };
  $("psize-def").onchange = function () {
    if (this.checked) delete P().iconSize; else P().iconSize = parseFloat(cfg.iconSize) || 1;
    touch(); showSizes(); renderPreview();
  };

  $("save").onclick = function () {
    for (var i = 0; i < cfg.pages.length; i++) for (var j = 0; j < cfg.pages[i].buttons.length; j++) delete cfg.pages[i].buttons[j]._autoLabel;
    var btn = $("save");
    if (btn.disabled) return;
    btn.disabled = true; btn.innerHTML = "Zapisuję…";
    xhr("POST", "/api/config", cfg, function (s, d) {
      btn.disabled = false;
      if (s === 200 && d && d.ok) { dirty = false; btn.innerHTML = "Zapisz"; msg("Zapisano. Panel odświeży się sam."); }
      else { btn.innerHTML = dirty ? "Zapisz *" : "Zapisz"; msg(saveError(s, d), true); }
    });
  };
  window.onbeforeunload = function () { if (dirty) return "Masz niezapisane zmiany."; };

  function fillList(id, list) {
    var dl = $(id); if (!dl) return;
    for (var i = 0; i < list.length; i++) { var o = document.createElement("option"); o.value = list[i]; dl.appendChild(o); }
  }

  xhr("GET", "/api/config?full=1", null, function (s, d) {
    if (s !== 200 || !d) { $("form").innerHTML = '<p class="hint">Nie mogę wczytać konfiguracji (' + s + ").</p>"; return; }
    cfg = d;
    if (!cfg.pages || !cfg.pages.length) cfg.pages = [{ name: "Strona 1", columns: 5, rows: 2, buttons: [] }];
    renderAll();
    xhr("GET", "/api/apps", null, function (s2, a) { if (a) { apps = a; fillList("dl-app", a); renderForm(); } });
    xhr("GET", "/api/shortcuts", null, function (s3, sc) { if (sc) { shortcuts = sc; fillList("dl-shortcut", sc); renderForm(); } });
    xhr("GET", "/api/state", null, function (s4, st) {
      if (st && st.outputs) { outputs = st.outputs.map(function (o) { return o.name; }); renderForm(); }
    });
  });
})();
