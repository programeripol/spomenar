/* Spomenar: sučelje. Mapu otvara samo za čitanje (mode: 'read'),
   pa preglednik ne dopušta nikakvu promjenu, brisanje ni upisivanje. */
(function () {
  'use strict';
  var S = window.Spomenar;
  var $ = function (id) { return document.getElementById(id); };

  var FULL_HASH_LIMIT = 256 * 1024 * 1024; // iznad ovoga hashiramo uzorak (početak, sredina, kraj)
  var SAMPLE = 1024 * 1024;
  var ROWS_STEP = 300;
  var GRID_STEP = 120;
  var HOME_GRID = 18;
  var gridUrls = {};
  var MAX_FOLDERS = 80;

  var state;
  var thumbUrls = [];
  resetState();

  function resetState() {
    state = { files: [], groups: [], plan: [], folders: [], cancel: false, shown: ROWS_STEP, filter: 'sve', folder: null, demo: false, query: '', gridShown: GRID_STEP };
  }

  function setPickDisabled(v) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-act="pick"]'), function (b) { b.disabled = v; });
  }
  if (!window.showDirectoryPicker) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-nosupport]'), function (n) { n.hidden = false; });
    setPickDisabled(true);
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-act="pick"]'), function (b) { b.addEventListener('click', pick); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-act="demo"]'), function (b) { b.addEventListener('click', loadDemo); });
  $('q').addEventListener('input', function () {
    state.query = $('q').value.trim().toLowerCase();
    state.shown = ROWS_STEP;
    renderPlan();
    if (state.query && state.plan.length) show('plan');
  });
  $('grid-more').addEventListener('click', function () { state.gridShown += GRID_STEP; renderGrid('grid-all', state.gridShown, true); });
  $('cancel').addEventListener('click', function () { state.cancel = true; $('cancel').disabled = true; });
  $('csv').addEventListener('click', downloadCsv);
  $('more').addEventListener('click', function () { state.shown += ROWS_STEP; renderPlan(); });
  $('folder-clear').addEventListener('click', function () { state.folder = null; state.shown = ROWS_STEP; renderPlan(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-go]'), function (b) {
    b.addEventListener('click', function () { show(b.getAttribute('data-go')); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
    b.addEventListener('click', function () {
      state.filter = b.getAttribute('data-filter');
      state.shown = ROWS_STEP;
      renderPlan();
    });
  });

  function show(view) {
    Array.prototype.forEach.call(document.querySelectorAll('.view'), function (v) { v.hidden = v.id !== 'view-' + view; });
    if (view === 'photos') renderGrid('grid-all', state.gridShown, true);
    Array.prototype.forEach.call(document.querySelectorAll('.tabbar button, .side button[data-go]'), function (b) {
      if (b.getAttribute('data-go') === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
  }

  function setStatus(msg) { $('status').textContent = msg; }

  async function pick() {
    var dir;
    try {
      dir = await window.showDirectoryPicker({ mode: 'read' });
    } catch (e) {
      return; // odustala
    }
    resetState();
    $('progress').hidden = false;
    $('cancel').disabled = false;
    setPickDisabled(true);
    setStatus('Skeniram…');
    try {
      await scan(dir, '');
      if (state.cancel) throw new Error('prekinuto');
      await findDuplicates();
      finish(dir.name);
    } catch (e) {
      setStatus(e && e.message === 'prekinuto' ? 'Prekinuto. Ništa nije promijenjeno.' : 'Greška: ' + (e && e.message ? e.message : e));
      $('cancel').hidden = true;
      setTimeout(function () { $('progress').hidden = true; $('cancel').hidden = false; }, 4000);
      setPickDisabled(false);
      return;
    }
    $('progress').hidden = true;
    setPickDisabled(false);
  }

  function finish(folderName) {
    state.groups = S.groupDuplicates(state.files);
    state.plan = S.buildPlan(state.files, state.groups);
    state.folders = S.groupByFolder(state.files, folderName);
    renderAll(folderName);
  }

  async function scan(dirHandle, prefix) {
    for await (var entry of dirHandle.values()) {
      if (state.cancel) return;
      var path = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.kind === 'directory') {
        await scan(entry, path);
      } else if (!S.isIgnored(entry.name)) {
        try {
          var file = await entry.getFile();
          var kind = S.classify(entry.name);
          var exif = null;
          if (kind === 'foto' && /^(jpe?g)$/.test(S.extOf(entry.name))) {
            exif = S.parseExifDate(await file.slice(0, 256 * 1024).arrayBuffer());
          }
          var picked = S.pickDate(exif, entry.name, file.lastModified);
          state.files.push({
            path: path, name: entry.name, size: file.size, kind: kind,
            date: picked.date, dateSource: picked.source, handle: entry, key: null, approx: false
          });
        } catch (e) {
          // datoteku koju ne možemo pročitati samo preskočimo
        }
        if (state.files.length % 50 === 0) setStatus('Skeniram… pronađeno ' + state.files.length + ' datoteka');
      }
    }
  }

  async function sha256Hex(buf) {
    var d = await crypto.subtle.digest('SHA-256', buf);
    return Array.prototype.map.call(new Uint8Array(d), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  async function hashFile(f) {
    var file = await f.handle.getFile();
    if (file.size <= FULL_HASH_LIMIT) {
      return { key: 'f:' + file.size + ':' + await sha256Hex(await file.arrayBuffer()), approx: false };
    }
    var mid = Math.floor(file.size / 2) - Math.floor(SAMPLE / 2);
    var parts = [file.slice(0, SAMPLE), file.slice(mid, mid + SAMPLE), file.slice(file.size - SAMPLE)];
    var buffers = await Promise.all(parts.map(function (p) { return p.arrayBuffer(); }));
    var total = buffers.reduce(function (n, b) { return n + b.byteLength; }, 0);
    var all = new Uint8Array(total), off = 0;
    buffers.forEach(function (b) { all.set(new Uint8Array(b), off); off += b.byteLength; });
    return { key: 's:' + file.size + ':' + await sha256Hex(all.buffer), approx: true };
  }

  async function findDuplicates() {
    var bySize = {};
    state.files.forEach(function (f) { if (f.size > 0) (bySize[f.size] = bySize[f.size] || []).push(f); });
    var candidates = [];
    Object.keys(bySize).forEach(function (k) { if (bySize[k].length > 1) candidates = candidates.concat(bySize[k]); });
    for (var i = 0; i < candidates.length; i++) {
      if (state.cancel) throw new Error('prekinuto');
      setStatus('Tražim duplikate… ' + (i + 1) + ' od ' + candidates.length + ' (' + candidates[i].name + ')');
      try {
        var h = await hashFile(candidates[i]);
        candidates[i].key = h.key;
        candidates[i].approx = h.approx;
      } catch (e) { /* preskoči */ }
    }
  }

  /* Primjer bez ijedne prave datoteke: samo da se vidi izgled. */
  function loadDemo() {
    resetState();
    state.demo = true;
    var specs = [
      ['Ljetovanje Poreč', 'foto', 112, 2024, 7], ['Tori', 'foto', 86, 2023, 9], ['Rođendan', 'foto', 38, 2023, 11],
      ['Venčanje', 'foto', 54, 2020, 9], ['Videi', 'video', 9, 2024, 2], ['Dokumenti', 'dokument', 34, 2019, 9],
      ['Izleti', 'foto', 61, 2022, 5]
    ];
    var i = 0;
    specs.forEach(function (s) {
      for (var n = 1; n <= s[2]; n++) {
        var ext = s[1] === 'foto' ? 'jpg' : s[1] === 'video' ? 'mp4' : 'pdf';
        var name = (s[1] === 'foto' ? 'IMG_' : s[1] === 'video' ? 'VID_' : 'dok_') + String(1000 + (i++)) + '.' + ext;
        state.files.push({
          path: s[0] + '/' + name, name: name, kind: s[1], size: s[1] === 'video' ? 180e6 : s[1] === 'dokument' ? 250e3 : 3.1e6 + (i % 7) * 4e5,
          date: { y: s[3], m: ((s[4] + n) % 12) + 1, d: (n % 27) + 1, hh: 10, mm: n % 60, ss: 0 }, dateSource: 'snimanje',
          key: null, approx: false
        });
      }
    });
    // nekoliko duplikata za primjer
    [['Tori', 'Izleti', 3], ['Ljetovanje Poreč', 'Rođendan', 4]].forEach(function (p) {
      var src = state.files.filter(function (f) { return f.path.indexOf(p[0] + '/') === 0; });
      var dst = state.files.filter(function (f) { return f.path.indexOf(p[1] + '/') === 0; });
      for (var k = 0; k < p[2]; k++) { src[k].key = dst[k].key = 'demo:' + p[0] + k; dst[k].size = src[k].size; }
    });
    finish('Primjer');
    $('folder').textContent = '· primjer (nisu tvoje datoteke)';
  }

  function stat(label, value) { return { label: label, value: value }; }

  function renderAll(folderName) {
    var count = { foto: 0, video: 0, dokument: 0, ostalo: 0 };
    state.files.forEach(function (f) { count[f.kind]++; });
    var extras = 0, approx = false;
    state.groups.forEach(function (g) { extras += g.extras.length; if (g.approx) approx = true; });
    var noDate = state.files.filter(function (f) { return f.dateSource === 'nepoznato'; }).length;

    $('folder').textContent = '· ' + folderName;
    $('n-foto').textContent = count.foto + (count.video ? ' + ' + count.video + ' videa' : '');
    $('n-doc').textContent = count.dokument + count.ostalo;
    $('n-folders').textContent = state.folders.length;
    $('n-dupes').textContent = extras + (extras === 1 ? ' kopija' : ' kopija');
    var notes = [];
    if (approx) notes.push('Za vrlo velike datoteke (preko 256 MB) uspoređujem uzorak sadržaja, pa su ti duplikati označeni kao "vjerojatni". Prije bilo kakvog brisanja pogledaj ih sama.');
    if (noDate) notes.push(noDate + ' datoteka nema pouzdan datum i ide u "Bez datuma".');
    $('notes').innerHTML = notes.map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('');
    $('summary').hidden = false;
    renderFolders();
    renderQuick();
    renderGrid('grid-home', HOME_GRID, false);
    $('home-more').hidden = false;
    var nPhotos = state.files.filter(function (f) { return f.kind === 'foto'; }).length;
    $('home-count').textContent = nPhotos > HOME_GRID ? '· prikazano ' + HOME_GRID + ' od ' + nPhotos : '· ' + nPhotos;
    $('home-all').hidden = nPhotos <= HOME_GRID;
    renderDupes();
    renderPlan();
    setStatus('');
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }

  function kindText(k) {
    var p = [];
    if (k.foto) p.push(k.foto + ' fotografija');
    if (k.video) p.push(k.video + ' videa');
    if (k.dokument) p.push(k.dokument + ' dokumenata');
    if (k.ostalo) p.push(k.ostalo + ' ostalog');
    return p.join(' · ');
  }

  function renderFolders() {
    thumbUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    thumbUrls = [];
    $('folders-empty').hidden = state.folders.length > 0;
    var list = $('folder-list');
    list.innerHTML = '';
    state.folders.slice(0, MAX_FOLDERS).forEach(function (g, idx) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.className = 'folder';
      btn.type = 'button';
      var thumb = document.createElement('span');
      thumb.className = 'thumb th-' + (idx % 4);
      thumb.setAttribute('aria-hidden', 'true');
      thumb.textContent = g.kinds.foto ? '🖼️' : g.kinds.video ? '🎞️' : '📄';
      btn.appendChild(thumb);
      var text = document.createElement('span');
      text.innerHTML = '<b>' + esc(g.name) + '</b><small>' + esc(g.count + ' datoteka · ' + S.humanSize(g.size)) + '<br>' + esc(kindText(g.kinds)) + '</small>';
      btn.appendChild(text);
      btn.addEventListener('click', function () { state.folder = g; state.shown = ROWS_STEP; renderPlan(); show('plan'); });
      li.appendChild(btn);
      list.appendChild(li);
      if (g.thumb && g.thumb.handle) loadThumb(g.thumb, thumb);
    });
    if (state.folders.length > MAX_FOLDERS) {
      var more = document.createElement('li');
      more.className = 'muted';
      more.textContent = 'Prikazano prvih ' + MAX_FOLDERS + ' mapa. Cijeli popis je u CSV-u.';
      list.appendChild(more);
    }
  }

  async function loadThumb(f, holder) {
    try {
      var file = await f.handle.getFile();
      var url = URL.createObjectURL(file);
      thumbUrls.push(url);
      var img = document.createElement('img');
      img.className = 'thumb';
      img.alt = '';
      img.decoding = 'async';
      img.src = url;
      img.addEventListener('load', function () { holder.replaceWith(img); });
    } catch (e) { /* ostaje ikona */ }
  }

  function renderDupes() {
    if (!state.groups.length) { $('dupes').innerHTML = '<p class="muted">Nisam našla duplikate.</p>'; return; }
    $('dupes').innerHTML = state.groups.slice(0, 100).map(function (g) {
      return '<div class="group"><div class="gh">' + esc(S.humanSize(g.size)) + ' · ' + (g.extras.length + 1) + ' kopije' +
        (g.approx ? ' · <em>vjerojatni duplikat</em>' : '') + '</div>' +
        '<div class="keep">ostaje: ' + esc(g.keep.path) + '</div>' +
        g.extras.map(function (x) { return '<div class="extra">duplikat: ' + esc(x.path) + '</div>'; }).join('') + '</div>';
    }).join('') + (state.groups.length > 100 ? '<p class="muted">Prikazano prvih 100 skupina. Cijeli popis je u CSV-u.</p>' : '');
  }

  function inFolder(row) {
    if (!state.folder) return true;
    return S.folderOf(row.from) === state.folder.key;
  }

  function renderPlan() {
    var q = state.query;
    var rows = state.plan.filter(function (r) {
      return (state.filter === 'sve' || r.action === state.filter) && inFolder(r) &&
        (!q || (r.from + ' ' + (r.to || '')).toLowerCase().indexOf(q) >= 0);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-filter') === state.filter ? 'true' : 'false');
    });
    $('folder-chip').hidden = !state.folder;
    if (state.folder) $('folder-chip-name').textContent = 'Mapa: ' + state.folder.name;
    var shown = rows.slice(0, state.shown);
    $('rows').innerHTML = shown.map(function (r) {
      var badge = r.source ? ' <span class="src src-' + r.source + '" title="Datum iz: ' + esc(r.source) + '">' + esc(SRC_LABEL[r.source] || '') + '</span>' : '';
      var napomena = r.action === 'preimenuj' ? '' : r.note;
      var novo = r.to ? r.to.slice(r.to.lastIndexOf('/') + 1) : '-';
      return '<tr class="' + r.action + '"><td>' + esc(r.action) + '</td><td>' + esc(r.from) + '</td><td>' + esc(novo) + badge + '</td><td>' + esc(napomena) + '</td></tr>';
    }).join('');
    $('more').hidden = rows.length <= state.shown;
    $('count').textContent = state.plan.length ? 'Prikazano ' + shown.length + ' od ' + rows.length : 'Još nema plana. Odaberi mapu na početnoj stranici ili pogledaj primjer.';
  }

  var PALETTE = [
    ['#f7d98a', '#fdf0c8'], ['#a9d3a0', '#e3f1df'], ['#c7b0ec', '#eee6fa'], ['#8cc7e8', '#def0fa'],
    ['#f5b08a', '#fde8dc'], ['#f4a3b6', '#fde0e6'], ['#8ccfdc', '#def2f5']
  ];
  var SRC_LABEL = { snimanje: 'snimanje', izmjena: 'izmjena', ime: 'ime', nepoznato: 'bez datuma' };
  var THUMB_OK = /^(jpe?g|png|webp|gif)$/;

  function renderQuick() {
    var box = $('quick');
    box.innerHTML = '';
    state.folders.slice(0, 7).forEach(function (g, i) {
      var c = PALETTE[i % PALETTE.length];
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'qf';
      b.style.setProperty('--bg', c[1]);
      b.style.setProperty('--f1', c[0]);
      b.style.setProperty('--f2', c[1] === '#fdf0c8' ? '#fbe6a6' : c[0]);
      b.innerHTML = '<svg aria-hidden="true"><use href="#i-folder-big"/></svg><b>' + esc(g.name) + '</b><small>' + esc(g.count) + ' datoteka</small>';
      b.addEventListener('click', function () { state.folder = g; state.shown = ROWS_STEP; renderPlan(); show('plan'); });
      box.appendChild(b);
    });
  }

  function renderGrid(id, limit, withCount) {
    var box = $(id);
    (gridUrls[id] || []).forEach(function (u) { URL.revokeObjectURL(u); });
    gridUrls[id] = [];
    box.innerHTML = '';
    var photos = state.files.filter(function (f) { return f.kind === 'foto'; });
    if (withCount) {
      $('photos-empty').hidden = photos.length > 0;
      $('photos-count').textContent = photos.length ? '· ' + photos.length : '';
      $('grid-more').hidden = photos.length <= limit;
    }
    photos.slice(0, limit).forEach(function (f, i) {
      var fig = document.createElement('figure');
      fig.className = 'cell th-' + (i % 4);
      var cap = document.createElement('figcaption');
      cap.textContent = f.name;
      fig.appendChild(cap);
      fig.tabIndex = 0;
      fig.setAttribute('role', 'button');
      fig.setAttribute('aria-label', 'Otvori ' + f.name);
      fig.addEventListener('click', function () { openLb(i, fig); });
      fig.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLb(i, fig); } });
      box.appendChild(fig);
      if (f.handle && THUMB_OK.test(S.extOf(f.name))) {
        f.handle.getFile().then(function (file) {
          var url = URL.createObjectURL(file);
          gridUrls[id].push(url);
          var img = document.createElement('img');
          img.alt = f.name;
          img.decoding = 'async';
          img.src = url;
          fig.insertBefore(img, cap);
        }).catch(function () {});
      }
    });
  }

  /* Pregled fotografije preko cijelog ekrana s listanjem */
  var lb = { i: -1, url: null, opener: null, token: 0 };
  var lbEl = $('lb'), lbImg = $('lb-img'), lbFall = $('lb-fallback'), lbCap = $('lb-cap');

  function photoList() { return state.files.filter(function (f) { return f.kind === 'foto'; }); }

  function openLb(i, opener) {
    lb.opener = opener || null;
    lbEl.hidden = false;
    document.body.style.overflow = 'hidden';
    showLb(i);
    lbEl.querySelector('.lb-close').focus();
  }

  function closeLb() {
    lbEl.hidden = true;
    document.body.style.overflow = '';
    lb.token++;
    if (lb.url) { URL.revokeObjectURL(lb.url); lb.url = null; }
    lbImg.removeAttribute('src');
    if (lb.opener && document.contains(lb.opener)) lb.opener.focus();
  }

  function showLb(i) {
    var photos = photoList();
    var n = photos.length;
    if (!n) { closeLb(); return; }
    lb.i = ((i % n) + n) % n;
    var f = photos[lb.i];
    var my = ++lb.token;
    lbCap.textContent = f.path + '  ·  ' + (lb.i + 1) + ' / ' + n;
    lbImg.hidden = true;
    lbFall.hidden = true;
    if (lb.url) { URL.revokeObjectURL(lb.url); lb.url = null; }
    if (f.handle && THUMB_OK.test(S.extOf(f.name))) {
      f.handle.getFile().then(function (file) {
        if (my !== lb.token) return;
        lb.url = URL.createObjectURL(file);
        lbImg.alt = f.name;
        lbImg.src = lb.url;
        lbImg.hidden = false;
      }).catch(function () {
        if (my !== lb.token) return;
        lbFall.textContent = 'Ne mogu otvoriti ovu datoteku.';
        lbFall.hidden = false;
      });
    } else {
      lbFall.textContent = f.handle ? 'Pregled nije dostupan za format .' + S.extOf(f.name) + ' u pregledniku.' : f.name + ' (primjer, nema prave slike)';
      lbFall.hidden = false;
    }
  }

  lbEl.querySelector('.lb-close').addEventListener('click', closeLb);
  lbEl.querySelector('.lb-prev').addEventListener('click', function () { showLb(lb.i - 1); });
  lbEl.querySelector('.lb-next').addEventListener('click', function () { showLb(lb.i + 1); });
  lbEl.addEventListener('click', function (e) { if (e.target === lbEl || e.target.classList.contains('lb-stage')) closeLb(); });
  document.addEventListener('keydown', function (e) {
    if (lbEl.hidden) return;
    if (e.key === 'Escape') closeLb();
    else if (e.key === 'ArrowLeft') showLb(lb.i - 1);
    else if (e.key === 'ArrowRight') showLb(lb.i + 1);
    else if (e.key === 'Tab') {
      var btns = Array.prototype.slice.call(lbEl.querySelectorAll('button'));
      var idx = btns.indexOf(document.activeElement);
      var next = e.shiftKey ? (idx <= 0 ? btns.length - 1 : idx - 1) : (idx === btns.length - 1 ? 0 : idx + 1);
      e.preventDefault();
      btns[next].focus();
    }
  });
  var touchX = null;
  lbEl.addEventListener('touchstart', function (e) { touchX = e.changedTouches[0].clientX; }, { passive: true });
  lbEl.addEventListener('touchend', function (e) {
    if (touchX === null) return;
    var dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 50) showLb(lb.i + (dx < 0 ? 1 : -1));
  }, { passive: true });

  function downloadCsv() {
    if (!state.plan.length) return;
    var blob = new Blob([S.planToCsv(state.plan)], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'spomenar-plan.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
})();
