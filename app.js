/* Spomenar: sučelje. Mapu otvara samo za čitanje (mode: 'read'),
   pa preglednik ne dopušta nikakvu promjenu, brisanje ni upisivanje. */
(function () {
  'use strict';
  var S = window.Spomenar;
  var $ = function (id) { return document.getElementById(id); };

  var FULL_HASH_LIMIT = 256 * 1024 * 1024; // iznad ovoga hashiramo uzorak (početak, sredina, kraj)
  var SAMPLE = 1024 * 1024;
  var ROWS_STEP = 300;

  var state = { files: [], groups: [], plan: [], cancel: false, shown: ROWS_STEP, filter: 'sve' };

  if (!window.showDirectoryPicker) {
    $('nosupport').hidden = false;
    $('start').disabled = true;
  }

  $('start').addEventListener('click', pick);
  $('cancel').addEventListener('click', function () { state.cancel = true; $('cancel').disabled = true; });
  $('csv').addEventListener('click', downloadCsv);
  $('more').addEventListener('click', function () { state.shown += ROWS_STEP; renderPlan(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
    b.addEventListener('click', function () {
      state.filter = b.getAttribute('data-filter');
      state.shown = ROWS_STEP;
      renderPlan();
    });
  });

  function setStatus(msg) { $('status').textContent = msg; }

  async function pick() {
    var dir;
    try {
      dir = await window.showDirectoryPicker({ mode: 'read' });
    } catch (e) {
      return; // odustala
    }
    state = { files: [], groups: [], plan: [], cancel: false, shown: ROWS_STEP, filter: 'sve' };
    $('result').hidden = true;
    $('progress').hidden = false;
    $('cancel').disabled = false;
    $('start').disabled = true;
    try {
      await scan(dir, '');
      if (state.cancel) throw new Error('prekinuto');
      await findDuplicates();
      state.groups = S.groupDuplicates(state.files);
      state.plan = S.buildPlan(state.files, state.groups);
      renderAll(dir.name);
    } catch (e) {
      setStatus(e && e.message === 'prekinuto' ? 'Prekinuto. Ništa nije promijenjeno.' : 'Greška: ' + (e && e.message ? e.message : e));
    } finally {
      $('start').disabled = false;
      $('progress').hidden = true;
    }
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

  function renderAll(folderName) {
    var count = { foto: 0, video: 0, dokument: 0, ostalo: 0 }, size = 0;
    state.files.forEach(function (f) { count[f.kind]++; size += f.size; });
    var extras = 0, wasted = 0, approx = false;
    state.groups.forEach(function (g) {
      extras += g.extras.length; wasted += g.size * g.extras.length; if (g.approx) approx = true;
    });
    var noDate = state.files.filter(function (f) { return f.dateSource === 'nepoznato'; }).length;

    $('folder').textContent = folderName;
    $('stats').innerHTML = [
      stat(state.files.length, 'datoteka (' + S.humanSize(size) + ')'),
      stat(count.foto, 'fotografija'),
      stat(count.video, 'videa'),
      stat(count.dokument + count.ostalo, 'dokumenata i ostalog'),
      stat(state.groups.length, 'skupina duplikata'),
      stat(S.humanSize(wasted), 'viška zbog duplikata (' + extras + ' kopija)')
    ].join('');
    var notes = [];
    if (approx) notes.push('Za vrlo velike datoteke (preko 256 MB) uspoređujem uzorak sadržaja, pa su ti duplikati označeni kao "vjerojatni". Prije bilo kakvog brisanja pogledaj ih sama.');
    if (noDate) notes.push(noDate + ' datoteka nema pouzdan datum i ide u "Bez datuma".');
    $('notes').innerHTML = notes.map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('');
    $('result').hidden = false;
    renderDupes();
    renderPlan();
    setStatus('');
  }

  function stat(n, label) {
    return '<div class="stat"><b>' + esc(String(n)) + '</b><span>' + esc(label) + '</span></div>';
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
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

  function renderPlan() {
    var rows = state.plan.filter(function (r) { return state.filter === 'sve' || r.action === state.filter; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-filter') === state.filter ? 'true' : 'false');
    });
    var shown = rows.slice(0, state.shown);
    $('rows').innerHTML = shown.map(function (r) {
      return '<tr class="' + r.action + '"><td>' + esc(r.action) + '</td><td>' + esc(r.from) + '</td><td>' + esc(r.to || '-') + '</td><td>' + esc(r.note) + '</td></tr>';
    }).join('');
    $('more').hidden = rows.length <= state.shown;
    $('count').textContent = 'Prikazano ' + shown.length + ' od ' + rows.length;
  }

  function downloadCsv() {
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
