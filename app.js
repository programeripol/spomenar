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
  function gridCols(el) {
    var t = getComputedStyle(el).gridTemplateColumns || '';
    var n = t.split(' ').filter(function (x) { return /px$/.test(x); }).length;
    return n > 0 ? n : 0;
  }
  function homeLimit() {
    var c = gridCols($('grid-home'));
    return c > 0 ? Math.max(c, Math.ceil(HOME_GRID / c) * c) : HOME_GRID;
  }
  var gridUrls = {};
  var MAX_FOLDERS = 80;

  var state;
  var thumbUrls = [];
  resetState();

  function resetState() {
    state = { files: [], groups: [], plan: [], folders: [], cancel: false, shown: ROWS_STEP, filter: 'sve', folder: null, demo: false, query: '', gridShown: GRID_STEP, roots: [], root: null, rootName: '', sel: {}, edits: {}, editing: null, byPath: {}, planBy: {}, viewRows: [], filteredRows: [], lastBatch: null };
  }

  function setPickDisabled(v) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-act="pick"]'), function (b) { b.disabled = v; });
  }
  if (!window.showDirectoryPicker) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-nosupport]'), function (n) { n.hidden = false; });
    setPickDisabled(true);
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-act="pick"]'), function (b) { b.addEventListener('click', pick); });
  $('restart').addEventListener('click', function () { location.reload(); });
  $('refresh').addEventListener('click', function () { refresh(); });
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
    if (view === 'photos') { fillYears(); renderGrid('grid-all', state.gridShown, true); }
    if (view === 'timeline') renderTimeline();
    if (view === 'docs') renderDocs();
    if (view === 'trash') renderTrash();
    var T = { home: 'Album', photos: 'Fotografije', docs: 'Dokumenti', timeline: 'Vremenska crta', plan: 'Prijedlog sređivanja', dupes: 'Duplikati', trash: 'Kanta' };
    $('ptitle').textContent = T[view] || 'Spomenar';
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
    await addDirs([dir]);
  }

  /* Dodaje jednu ili više mapa (odabir ili povlačenje). Ako su već dodane mape, nove se dodaju na njih. */
  async function addDirs(dirs) {
    if (!dirs.length) return;
    var adding = state.files.length > 0 && !state.demo && state.roots.length > 0;
    if (!adding) resetState();
    var fresh = [];
    for (var d = 0; d < dirs.length; d++) {
      var dir = dirs[d], dup = false;
      for (var j = 0; j < state.roots.length + fresh.length; j++) {
        var r = j < state.roots.length ? state.roots[j] : fresh[j - state.roots.length];
        if (r.dir.isSameEntry && await r.dir.isSameEntry(dir)) { dup = true; break; }
      }
      if (!dup) fresh.push({ dir: dir, name: dir.name });
    }
    if (!fresh.length) {
      setStatus('Te mape su već dodane.'); $('progress').hidden = false;
      setTimeout(function () { $('progress').hidden = true; }, 3000);
      return;
    }
    var total = state.roots.length + fresh.length;
    if (total > 1 && state.roots.length === 1) {
      // prva mapa dobiva svoje ime ispred putova, da se mape ne pomiješaju
      var first = state.roots[0].name;
      state.files.forEach(function (f) { f.path = first + '/' + f.path; });
      state.sel = {}; state.edits = {}; state.editing = null;
    }
    var used = state.roots.map(function (r) { return r.name; });
    fresh.forEach(function (r) {
      var base = r.name, nm = base, n = 2;
      while (used.indexOf(nm) >= 0) nm = base + ' (' + (n++) + ')';
      r.name = nm; used.push(nm);
    });
    var prefixed = total > 1;
    state.roots = state.roots.concat(fresh);
    state.root = state.roots[0].dir;
    state.rootName = state.roots.map(function (r) { return r.name; }).join(', ');
    $('apply-msg').textContent = '';
    $('undo').hidden = true;
    $('log').hidden = true;
    $('progress').hidden = false;
    $('cancel').disabled = false;
    setPickDisabled(true);
    setStatus('Skeniram…');
    try {
      for (var k = 0; k < fresh.length; k++) {
        await scan(fresh[k].dir, prefixed ? fresh[k].name : '');
        if (state.cancel) throw new Error('prekinuto');
      }
      await findDuplicates();
      finish(state.rootName);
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

  /* Osvježi: ponovno skenira iste mape (bez ponovnog biranja), npr. nakon kopiranja. */
  async function refresh() {
    if (!state.roots.length || state.demo) return;
    var roots = state.roots, keep = state.mainKey;
    var prefixed = roots.length > 1;
    state.files = []; state.groups = []; state.plan = []; state.folders = [];
    state.cancel = false; state.sel = {}; state.edits = {}; state.editing = null; state.lastBatch = null;
    thumbCache = {};
    $('apply-msg').textContent = '';
    $('undo').hidden = true;
    $('log').hidden = true;
    $('progress').hidden = false;
    $('cancel').disabled = false;
    setPickDisabled(true);
    setStatus('Osvježavam…');
    try {
      for (var k = 0; k < roots.length; k++) {
        await scan(roots[k].dir, prefixed ? roots[k].name : '');
        if (state.cancel) throw new Error('prekinuto');
      }
      await findDuplicates();
      state.mainKey = keep;
      finish(state.rootName);
    } catch (e) {
      setStatus(e && e.message === 'prekinuto' ? 'Prekinuto.' : 'Greška: ' + (e && e.message ? e.message : e));
      setTimeout(function () { $('progress').hidden = true; }, 4000);
      setPickDisabled(false);
      return;
    }
    $('progress').hidden = true;
    setPickDisabled(false);
    notify('Osvježeno: ' + state.files.length + ' datoteka.');
  }

  /* Povlačenje više mapa odjednom na stranicu (Chrome/Edge). */
  function setupDrop() {
    var zone = document.querySelector('.dhero .drop');
    var over = function (e) { if (window.showDirectoryPicker && e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) { e.preventDefault(); document.body.classList.add('dragging'); } };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', function (e) { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
    window.addEventListener('drop', async function (e) {
      if (!window.showDirectoryPicker || !e.dataTransfer) return;
      e.preventDefault();
      document.body.classList.remove('dragging');
      var items = Array.prototype.slice.call(e.dataTransfer.items || []).filter(function (i) { return i.kind === 'file'; });
      var promises = items.map(function (i) { return i.getAsFileSystemHandle ? i.getAsFileSystemHandle() : Promise.resolve(null); });
      var handles = (await Promise.all(promises)).filter(function (h) { return h && h.kind === 'directory'; });
      if (!handles.length) { setStatus('Povuci mape (ne pojedinačne datoteke).'); $('progress').hidden = false; setTimeout(function () { $('progress').hidden = true; }, 3000); return; }
      await addDirs(handles);
    });
  }
  setupDrop();

  function finish(folderName) {
    state.groups = S.groupDuplicates(state.files, state.mainKey);
    state.plan = S.buildPlan(state.files, state.groups, state.roots.length === 1 ? state.roots[0].name : '');
    state.folders = S.groupByFolder(state.files, folderName);
    state.byPath = {};
    state.files.forEach(function (f) { state.byPath[f.path] = f; });
    state.planBy = {};
    state.plan.forEach(function (r) { state.planBy[r.from] = r; });
    renderAll(folderName);
  }

  /* Prolazi kroz glavne kutije MP4/MOV datoteke dok ne nađe 'moov', pa čita datum iz njega. */
  async function readMoovDate(file) {
    try {
      var pos = 0;
      for (var n = 0; n < 64 && pos + 16 <= file.size; n++) {
        var hv = new DataView(await file.slice(pos, pos + 16).arrayBuffer());
        var size = hv.getUint32(0), type = hv.getUint32(4), hdr = 8;
        if (size === 1) { size = hv.getUint32(8) * 4294967296 + hv.getUint32(12); hdr = 16; }
        else if (size === 0) size = file.size - pos;
        if (size < hdr) return null;
        if (type === 0x6D6F6F76) { // moov
          return S.parseMoovDate(await file.slice(pos + hdr, Math.min(pos + size, pos + hdr + 65536)).arrayBuffer());
        }
        pos += size;
      }
    } catch (e) { /* nema datuma */ }
    return null;
  }

  var TRASH = '_Spomenar_kanta';
  async function scan(dirHandle, prefix) {
    for await (var entry of dirHandle.values()) {
      if (state.cancel) return;
      var path = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.kind === 'directory') {
        if (entry.name === TRASH) continue;
        await scan(entry, path);
      } else if (!S.isIgnored(entry.name)) {
        try {
          var file = await entry.getFile();
          var kind = S.classify(entry.name);
          var exif = null;
          var ext = S.extOf(entry.name);
          if (kind === 'foto' && /^(jpe?g)$/.test(ext)) {
            exif = S.parseExifDate(await file.slice(0, 256 * 1024).arrayBuffer());
          } else if (kind === 'foto' && ext === 'png') {
            exif = S.parsePngDate(await file.slice(0, 256 * 1024).arrayBuffer());
          } else if (kind === 'video' && /^(mp4|mov|m4v|3gp)$/.test(ext)) {
            exif = await readMoovDate(file);
          }
          var picked = S.pickDate(exif, entry.name, file.lastModified);
          state.files.push({
            path: path, name: entry.name, size: file.size, kind: kind,
            date: picked.date, dateSource: picked.source, handle: entry, parent: dirHandle, key: null, approx: false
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
      if (candidates[i].key) continue;
      setStatus('Tražim duplikate… ' + (i + 1) + ' od ' + candidates.length + ' (' + candidates[i].name + ')');
      try {
        var h = await hashFile(candidates[i]);
        candidates[i].key = h.key;
        candidates[i].approx = h.approx;
      } catch (e) { /* preskoči */ }
    }
  }


  function stat(label, value) { return { label: label, value: value }; }

  /* Dvije polaroid fotke na vrhu prikazuju prave fotke: po jedna iz svake dodane mape, ili dvije iz prve. */
  var polUrls = [];
  /* Sličice: fotke i videi dobivaju malu sličicu (za video prvi kadar). Spremaju se u memoriju dok je stranica otvorena. */
  var thumbCache = {}, thumbQ = [], thumbBusy = 0;
  function waitEv(el, ev, ms) {
    return new Promise(function (res, rej) {
      var t = setTimeout(function () { rej(new Error('timeout')); }, ms || 8000);
      el.addEventListener(ev, function h() { clearTimeout(t); el.removeEventListener(ev, h); res(); });
      el.addEventListener('error', function () { clearTimeout(t); rej(new Error('err')); }, { once: true });
    });
  }
  async function makeThumb(f) {
    var file = await f.handle.getFile();
    var W = 180, src, vw, vh, cleanup = function () {};
    var url = URL.createObjectURL(file);
    try {
      if (f.kind === 'video') {
        var v = document.createElement('video');
        v.muted = true; v.preload = 'metadata'; v.playsInline = true;
        v.src = url;
        await waitEv(v, 'loadedmetadata');
        var dur = v.duration && isFinite(v.duration) ? v.duration : 2;
        var probe = document.createElement('canvas'); probe.width = 24; probe.height = 24;
        var pctx = probe.getContext('2d', { willReadFrequently: true });
        var best = -1, bestT = Math.min(1, dur / 4);
        var tries = [Math.min(1, dur / 4), dur * 0.25, dur * 0.5, dur * 0.75];
        for (var ti = 0; ti < tries.length; ti++) {
          var sk = waitEv(v, 'seeked');
          v.currentTime = Math.min(Math.max(tries[ti], 0), Math.max(dur - 0.05, 0));
          await sk;
          pctx.drawImage(v, 0, 0, 24, 24);
          var px = pctx.getImageData(0, 0, 24, 24).data, sum = 0;
          for (var pi = 0; pi < px.length; pi += 4) sum += px[pi] * 0.3 + px[pi + 1] * 0.59 + px[pi + 2] * 0.11;
          var lum = sum / (px.length / 4);
          if (lum > best) { best = lum; bestT = tries[ti]; }
          if (lum > 22) break;
        }
        if (best < 22 && v.currentTime !== bestT) { var sk2 = waitEv(v, 'seeked'); v.currentTime = Math.min(bestT, Math.max(dur - 0.05, 0)); await sk2; }
        src = v; vw = v.videoWidth; vh = v.videoHeight;
        cleanup = function () { v.removeAttribute('src'); v.load(); };
      } else {
        var im = new Image();
        im.src = url;
        await waitEv(im, 'load');
        src = im; vw = im.naturalWidth; vh = im.naturalHeight;
      }
      if (!vw || !vh) return null;
      var c = document.createElement('canvas');
      c.width = W; c.height = Math.max(1, Math.round(W * vh / vw));
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
      var out = c.toDataURL('image/jpeg', 0.72);
      cleanup();
      return out;
    } finally { URL.revokeObjectURL(url); }
  }
  function thumbPump() {
    while (thumbBusy < 3 && thumbQ.length) {
      var job = thumbQ.shift();
      thumbBusy++;
      job(function () { thumbBusy--; thumbPump(); });
    }
  }
  function thumbFor(f) {
    if (!f || !f.handle) return Promise.resolve(null);
    if (f.kind === 'foto' && !/^(jpe?g|png|webp|gif)$/.test(S.extOf(f.name))) return Promise.resolve(null);
    if (thumbCache[f.path]) return thumbCache[f.path];
    thumbCache[f.path] = new Promise(function (res) {
      thumbQ.push(function (done) { makeThumb(f).then(res, function () { res(null); }).then(done, done); });
      thumbPump();
    });
    return thumbCache[f.path];
  }
  function putThumb(el, f) {
    thumbFor(f).then(function (url) {
      if (!url && el.isConnected && f.kind === 'video' && !el.querySelector('.noprev')) {
        var np = document.createElement('span'); np.className = 'noprev'; np.textContent = S.extOf(f.name).toUpperCase(); np.title = 'Preglednik ne može prikazati sličicu za ovaj format. Datoteka je u redu.';
        el.appendChild(np);
      }
      if (!url || !el.isConnected) return;
      var img = document.createElement('img');
      img.alt = '';
      img.src = url;
      var ic = el.querySelector('.cell-ic, .pt-ic');
      if (ic) ic.remove();
      if (el.classList.contains('dph')) { var keepPl = el.querySelector('.play'); el.textContent = ''; if (keepPl) el.appendChild(keepPl); }
      el.insertBefore(img, el.firstChild);
      if (f.kind === 'video' && !el.querySelector('.play')) { var pl = document.createElement('span'); pl.className = 'play'; pl.setAttribute('aria-hidden', 'true'); pl.textContent = '▶'; el.appendChild(pl); }
    });
  }
  var thumbObs = null;
  function observeThumbs(root) {
    var els = root.querySelectorAll('.pt');
    Array.prototype.forEach.call(els, function (el) {
      var f = state.byPath[el.getAttribute('data-p')];
      if (!f) return;
      if (!window.IntersectionObserver) { putThumb(el, f); return; }
      if (!thumbObs) thumbObs = new IntersectionObserver(function (ents) {
        ents.forEach(function (en) { if (en.isIntersecting) { thumbObs.unobserve(en.target); var ff = state.byPath[en.target.getAttribute('data-p')]; if (ff) putThumb(en.target, ff); } });
      }, { rootMargin: '300px' });
      thumbObs.observe(el);
    });
  }

  function isThumb(f) { return f.kind === 'foto' && f.handle && /^(jpe?g|png|webp|gif)$/.test(S.extOf(f.name)); }
  async function renderPolaroids() {
    polUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    polUrls = [];
    var pols = document.querySelectorAll('.astack .pol');
    Array.prototype.forEach.call(pols, function (el) { el.classList.remove('has-img'); el.style.removeProperty('--img'); });
    if (state.demo) return;
    var photos = state.files.filter(isThumb);
    if (!photos.length) return;
    var picks = [];
    if (state.roots.length > 1) {
      state.roots.forEach(function (r) {
        var f = photos.filter(function (x) { return x.path.indexOf(r.name + '/') === 0; })[0];
        if (f && picks.length < 2) picks.push(f);
      });
    }
    for (var i = 0; i < photos.length && picks.length < 2; i++) if (picks.indexOf(photos[i]) < 0) picks.push(photos[i]);
    for (var k = 0; k < picks.length && k < pols.length; k++) {
      try {
        var file = await picks[k].handle.getFile();
        var url = URL.createObjectURL(file);
        polUrls.push(url);
        pols[k].style.setProperty('--img', 'url("' + url + '")');
        pols[k].classList.add('has-img');
      } catch (e) { /* preskoči */ }
    }
  }

  function niceName(n) { return String(n).replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim(); }

  function renderAll(folderName) {
    var count = { foto: 0, video: 0, dokument: 0, ostalo: 0 };
    state.files.forEach(function (f) { count[f.kind]++; });
    var approx = false;
    state.groups.forEach(function (g) { if (g.approx) approx = true; });
    var docs = count.dokument + count.ostalo;
    var parts = [count.foto + ' ' + (count.foto === 1 ? 'fotografija' : 'fotografija')];
    if (count.video) parts.push(count.video + ' ' + (count.video === 1 ? 'video' : 'videa'));
    parts.push(docs + ' ' + (docs === 1 ? 'dokument' : 'dokumenata'));
    $('album-stats').textContent = parts.join(' · ');
    $('album-title').textContent = state.roots.length === 1 ? niceName(state.roots[0].name) : 'Moje uspomene';
    var notes = [];
    if (approx) notes.push('Za vrlo velike datoteke (preko 256 MB) uspoređujem uzorak sadržaja, pa su ti duplikati označeni kao "vjerojatni". Prije bilo kakvog brisanja pogledaj ih sama.');
    $('notes').innerHTML = notes.map(function (n) { return '<p>' + esc(n) + '</p>'; }).join('');
    $('album').hidden = false;
    document.body.classList.add('has-data');
    updateKindBar();
    renderPolaroids();
    renderQuick();
    renderHomeGrid();
    renderDupes();
    renderPlan();
    renderDocs();
    setStatus('');
  }

  /* Globalni filter vrste: vrijedi u svim prikazima. */
  var gk = 'sve';
  function kindOk(f) {
    if (!f) return true;
    if (gk === 'foto') return f.kind === 'foto';
    if (gk === 'video') return f.kind === 'video';
    if (gk === 'doc') return f.kind === 'dokument' || f.kind === 'ostalo';
    return true;
  }
  function visGroups() { return state.groups.filter(function (g) { return kindOk(g.keep); }); }
  function updateKindBar() {
    var bar = $('kindbar');
    bar.hidden = !state.files.length;
    var n = { sve: state.files.length, foto: 0, video: 0, doc: 0 };
    state.files.forEach(function (f) { if (f.kind === 'foto') n.foto++; else if (f.kind === 'video') n.video++; else n.doc++; });
    var names = { sve: 'Sve', foto: 'Fotografije', video: 'Videi', doc: 'Dokumenti i ostalo' };
    Array.prototype.forEach.call(document.querySelectorAll('[data-gk]'), function (b) {
      var k = b.getAttribute('data-gk');
      b.textContent = names[k] + ' (' + n[k] + ')';
      b.classList.toggle('on', k === gk);
      b.setAttribute('aria-pressed', k === gk ? 'true' : 'false');
    });
  }
  function redrawKind() {
    updateKindBar();
    state.shown = ROWS_STEP; state.gridShown = GRID_STEP;
    renderHomeGrid(); renderDupes(); renderPlan(); renderDocs();
    if (!$('view-photos').hidden) { fillYears(); redrawPhotos(); }
    if (!$('view-timeline').hidden) renderTimeline();
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-gk]'), function (b) {
    b.addEventListener('click', function () { gk = b.getAttribute('data-gk'); redrawKind(); });
  });
  var lastHomeCols = 0, homeRz = null;
  window.addEventListener('resize', function () { clearTimeout(homeRz); homeRz = setTimeout(function () { var c = gridCols($('grid-home')); if (c && c !== lastHomeCols && !$('album').hidden) { lastHomeCols = c; renderHomeGrid(); } }, 250); });
  function homeList() { return state.files.filter(kindOk); }
  function renderHomeGrid() {
    var list = homeList(), lim = homeLimit();
    lastHomeCols = gridCols($('grid-home'));
    renderGrid('grid-home', lim, false, list);
    $('home-count').textContent = list.length > lim ? '· prikazano ' + lim + ' od ' + list.length : '· ' + list.length;
    $('home-all').hidden = list.length <= lim;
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

  var dupUrls = [];
  var dupObserver = null;

  function identOf(f) { return f.key ? f.key : 'p:' + f.path; }

  function renderDupeSummary() {
    var extras = 0, saved = 0;
    var vg = visGroups();
    vg.forEach(function (g) { extras += g.extras.length; saved += g.size * g.extras.length; });
    $('dupe-total').innerHTML = extras
      ? 'Ukupno <b>' + extras + '</b> ' + (extras === 1 ? 'suvišna kopija' : 'suvišnih kopija') + ', u <b>' + vg.length + '</b> ' + (vg.length === 1 ? 'skupini' : 'skupina') + '. Zauzimaju <b>' + esc(S.humanSize(saved)) + '</b>, a ako ih jednom sama obrišeš, toliko ćeš osloboditi.'
      : 'Nema duplikata.';
    var mk = $('main-folder');
    mk.innerHTML = '<option value="">Automatski (kraći naziv)</option>' + state.folders.map(function (g) { return '<option value="' + esc(g.key) + '">' + esc(g.name) + '</option>'; }).join('');
    mk.value = state.mainKey || '';
    if (mk.value !== (state.mainKey || '')) { state.mainKey = ''; mk.value = ''; }
    $('main-wrap').hidden = state.folders.length < 2;
    var sel = [$('cmp-a'), $('cmp-b')];
    $('cmp').hidden = state.folders.length < 2;
    var keepA = sel[0].value, keepB = sel[1].value;
    /* Glavna mapa je uvijek prva (Mapa A), ostale slijede istim redom kao gore. */
    var ordered = state.folders.slice();
    if (state.mainKey) ordered.sort(function (x, y) { return (y.key === state.mainKey) - (x.key === state.mainKey); });
    if (state.mainKey && cmpMain !== state.mainKey) { keepA = state.mainKey; keepB = ''; }
    cmpMain = state.mainKey || '';
    sel.forEach(function (el, n) {
      el.innerHTML = ordered.map(function (g) { return '<option value="' + esc(g.key) + '">' + esc(g.name) + ' (' + g.count + ')</option>'; }).join('');
      var want = n === 0 ? keepA : keepB;
      if (want && Array.prototype.some.call(el.options, function (o) { return o.value === want; })) el.value = want;
      else el.selectedIndex = Math.min(n, state.folders.length - 1);
    });
    renderCompare();
  }

  function renderCompare() {
    var out = $('cmp-out');
    out.innerHTML = '';
    if ($('cmp').hidden) return;
    var ka = $('cmp-a').value, kb = $('cmp-b').value;
    if (ka === kb) { out.innerHTML = '<p class="muted">Odaberi dvije različite mape.</p>'; return; }
    var fa = state.files.filter(function (f) { return S.folderOf(f.path) === ka && kindOk(f); });
    var fb = state.files.filter(function (f) { return S.folderOf(f.path) === kb && kindOk(f); });
    var ia = {}, ib = {};
    fa.forEach(function (f) { (ia[identOf(f)] = ia[identOf(f)] || []).push(f); });
    fb.forEach(function (f) { (ib[identOf(f)] = ib[identOf(f)] || []).push(f); });
    var both = [], onlyA = [], onlyB = [];
    Object.keys(ia).forEach(function (k) { (ib[k] ? both : onlyA).push(ia[k][0]); });
    Object.keys(ib).forEach(function (k) { if (!ia[k]) onlyB.push(ib[k][0]); });
    var nameA = $('cmp-a').selectedOptions[0].textContent.replace(/ \(\d+\)$/, '');
    var nameB = $('cmp-b').selectedOptions[0].textContent.replace(/ \(\d+\)$/, '');
    var parts = [
      { id: 'both', label: 'Iste u obje mape', n: both.length, list: both, cls: 't-mint' },
      { id: 'a', label: 'Samo u ' + nameA, n: onlyA.length, list: onlyA, cls: 't-yellow', dest: { key: kb, name: nameB } },
      { id: 'b', label: 'Samo u ' + nameB, n: onlyB.length, list: onlyB, cls: 't-lilac', dest: { key: ka, name: nameA } }
    ];
    var tiles = document.createElement('div');
    tiles.className = 'cmp-tiles';
    var detail = document.createElement('div');
    detail.className = 'cmp-detail';
    parts.forEach(function (pt) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tile ' + pt.cls;
      b.innerHTML = '<b>' + esc(pt.label) + '</b><span>' + pt.n + '</span>';
      b.addEventListener('click', function () { showCmpList(detail, pt.list, pt.label, pt.dest); });
      tiles.appendChild(b);
    });
    out.appendChild(tiles);
    out.appendChild(detail);
    var p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Uspoređuje se sadržaj, ne ime. Ako ista fotka postoji dvaput u istoj mapi, ovdje se broji jednom, pa zbroj može biti manji od broja duplikata gore.';
    out.appendChild(p);
  }

  /* Kopiranje u drugu mapu: samo stvara NOVE datoteke. Ništa se ne briše, ne prepisuje i ne mijenja u izvoru. */
  async function dirForKey(key) {
    if (state.roots.length > 1) {
      var r = state.roots.filter(function (x) { return x.name === key; })[0];
      return r ? r.dir : null;
    }
    var root = state.roots[0].dir;
    return key ? root.getDirectoryHandle(key) : root;
  }
  function freeName(name, taken) {
    var dot = name.lastIndexOf('.'), stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    var n = 2, nm = name;
    while (taken[nm.toLowerCase()]) nm = stem + '_' + (n++) + ext;
    return nm;
  }
  function addCopyBar(box, all, dest, sel) {
    var chosen = function () { return all.filter(function (f) { return sel[f.path]; }); };
    var bar = document.createElement('div');
    bar.className = 'copybar';
    var msg = document.createElement('p');
    msg.className = 'muted copymsg';
    msg.setAttribute('aria-live', 'polite');
    var go = document.createElement('button');
    go.type = 'button'; go.className = 'primary';
    var upd = function () { var n = chosen().length; go.textContent = 'Kopiraj označene (' + n + ') u ' + dest.name; go.disabled = n === 0; };
    var ok = document.createElement('button');
    ok.type = 'button'; ok.className = 'primary'; ok.hidden = true; ok.textContent = 'Da, kopiraj';
    var no = document.createElement('button');
    no.type = 'button'; no.hidden = true; no.textContent = 'Odustani';
    var stop = document.createElement('button');
    stop.type = 'button'; stop.hidden = true; stop.textContent = 'Prekini';
    var refreshBtn = document.createElement('button');
    refreshBtn.type = 'button'; refreshBtn.className = 'primary'; refreshBtn.hidden = true; refreshBtn.textContent = 'Osvježi';
    refreshBtn.addEventListener('click', function () { refresh(); });
    go.addEventListener('click', function () {
      go.hidden = true; ok.hidden = false; no.hidden = false;
      msg.textContent = 'Kopirat će se ' + chosen().length + ' datoteka u mapu ' + dest.name + '. Originali ostaju gdje jesu, ništa se ne briše ni ne prepisuje (ako ime već postoji, novoj se doda _2).';
    });
    no.addEventListener('click', function () { go.hidden = false; ok.hidden = true; no.hidden = true; msg.textContent = ''; });
    ok.addEventListener('click', async function () {
      ok.hidden = true; no.hidden = true;
      var list = chosen();
      msg.textContent = 'Čekam dopuštenje za pisanje…';
      if (!(await ensureWrite())) { msg.textContent = 'Dopuštenje za pisanje nije odobreno, pa se ništa nije kopiralo.'; go.hidden = false; return; }
      var dir;
      try { dir = await dirForKey(dest.key); } catch (e) { dir = null; }
      if (!dir) { msg.textContent = 'Ne mogu otvoriti ciljnu mapu.'; go.hidden = false; return; }
      var taken = {};
      try { for await (var ent of dir.values()) taken[ent.name.toLowerCase()] = 1; } catch (e) { /* nastavi */ }
      var done = 0, failed = [], stopped = false;
      stop.hidden = false;
      stop.onclick = function () { stopped = true; stop.hidden = true; };
      for (var i = 0; i < list.length; i++) {
        if (stopped) break;
        var f = list[i], nm = freeName(baseOf(f.path), taken);
        msg.textContent = 'Kopiram ' + (i + 1) + ' od ' + list.length + '…';
        try {
          var file = await f.handle.getFile();
          var fh = await dir.getFileHandle(nm, { create: true });
          var w = await fh.createWritable();
          await file.stream().pipeTo(w);
          taken[nm.toLowerCase()] = 1;
          done++;
        } catch (e) { failed.push(baseOf(f.path)); }
      }
      stop.hidden = true;
      refreshBtn.hidden = false;
      msg.textContent = 'Kopirano ' + done + ' od ' + list.length + (stopped ? ' (prekinuto)' : '') + ' u ' + dest.name + '.' + (failed.length ? ' Nije uspjelo: ' + failed.slice(0, 5).join(', ') + (failed.length > 5 ? ' i još ' + (failed.length - 5) : '') + '.' : '') + ' Klikni Osvježi za nove brojke.';
      notify('Kopirano ' + done + ' datoteka u ' + dest.name + '.');
    });
    var all1 = document.createElement('button');
    all1.type = 'button'; all1.textContent = 'Označi sve';
    all1.addEventListener('click', function () { all.forEach(function (f) { sel[f.path] = true; }); box.querySelectorAll('.cp-sel').forEach(function (c) { c.checked = true; }); upd(); });
    var none1 = document.createElement('button');
    none1.type = 'button'; none1.textContent = 'Poništi odabir';
    none1.addEventListener('click', function () { all.forEach(function (f) { sel[f.path] = false; }); box.querySelectorAll('.cp-sel').forEach(function (c) { c.checked = false; }); upd(); });
    upd();
    bar.appendChild(all1); bar.appendChild(none1);
    bar.appendChild(go); bar.appendChild(ok); bar.appendChild(no); bar.appendChild(stop); bar.appendChild(refreshBtn); bar.appendChild(msg);
    box.appendChild(bar);
    return upd;
  }

  function showCmpList(box, list, label, dest) {
    dupUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    dupUrls = [];
    box.innerHTML = '<h4>' + esc(label) + ' · ' + list.length + '</h4>';
    if (!list.length) { box.innerHTML += '<p class="muted">Ništa.</p>'; return; }
    var sel = {}, upd = null;
    list.forEach(function (f) { sel[f.path] = true; });
    if (dest && !state.demo) upd = addCopyBar(box, list, dest, sel);
    var row = document.createElement('div');
    row.className = 'cmp-grid';
    box.appendChild(row);
    var more = document.createElement('button');
    more.type = 'button'; more.className = 'ghost';
    box.appendChild(more);
    var shown = 0;
    function addMore() {
      list.slice(shown, shown + 60).forEach(function (f) {
        var card = document.createElement('figure');
        card.className = 'dc';
        var ph = document.createElement('div');
        ph.className = 'dph';
        ph.innerHTML = f.kind === 'video' ? '<span class="play" aria-hidden="true">▶</span>' : '<span class="pt-ic">' + (f.kind === 'foto' ? '🖼️' : '📄') + '</span>';
        ph._file = f;
        card.appendChild(ph);
        if (upd) {
          var cb = document.createElement('input');
          cb.type = 'checkbox'; cb.className = 'cp-sel'; cb.checked = !!sel[f.path];
          cb.setAttribute('aria-label', 'Kopiraj ' + baseOf(f.path));
          cb.addEventListener('change', function () { sel[f.path] = cb.checked; upd(); });
          card.appendChild(cb);
        }
        var cap = document.createElement('figcaption');
        cap.innerHTML = '<b>' + esc(baseOf(f.path)) + '</b><small>' + esc(S.humanSize(f.size)) + '</small>';
        card.appendChild(cap);
        row.appendChild(card);
        if (f.kind === 'video' && f.handle) putThumb(ph, f);
        else if (isThumb(f)) loadDupImg(ph);
      });
      shown = Math.min(list.length, shown + 60);
      more.hidden = shown >= list.length;
      more.textContent = 'Prikaži još (' + (list.length - shown) + ')';
    }
    more.addEventListener('click', addMore);
    addMore();
  }

  $('main-folder').addEventListener('change', function () {
    state.mainKey = this.value;
    state.groups = S.groupDuplicates(state.files, state.mainKey);
    state.plan = S.buildPlan(state.files, state.groups, state.roots.length === 1 ? state.roots[0].name : '');
    state.planBy = {};
    state.plan.forEach(function (r) { state.planBy[r.from] = r; });
    renderDupes();
  });
  $('cmp-a').addEventListener('change', renderCompare);
  $('cmp-b').addEventListener('change', renderCompare);

  var dupeKind = 'sve', cmpMain = '';
  Array.prototype.forEach.call(document.querySelectorAll('[data-dk]'), function (b) { b.addEventListener('click', function () { dupeKind = b.getAttribute('data-dk'); renderDupes(); }); });

  function renderDupes() {
    renderDupeSummary();
    var box = $('dupes');
    dupUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    dupUrls = [];
    if (dupObserver) dupObserver.disconnect();
    box.innerHTML = '';
    var vgs = visGroups();
    if (!vgs.length) { box.innerHTML = '<p class="muted">Nisam našla duplikate.</p>'; $('dupe-kind').hidden = true; return; }
    var sameOf = function (g) { var d = dirOf(g.keep.path); return g.extras.every(function (x) { return dirOf(x.path) === d; }); };
    var nSame = vgs.filter(sameOf).length, nDiff = vgs.length - nSame;
    $('dupe-kind').hidden = false;
    Array.prototype.forEach.call(document.querySelectorAll('[data-dk]'), function (b) {
      var k = b.getAttribute('data-dk');
      b.textContent = (k === 'sve' ? 'Sve' : k === 'ista' ? 'U istoj mapi' : 'U različitim mapama') + ' (' + (k === 'sve' ? vgs.length : k === 'ista' ? nSame : nDiff) + ')';
      b.setAttribute('aria-pressed', dupeKind === k ? 'true' : 'false');
    });
    var shownGroups = vgs.filter(function (g) { return dupeKind === 'sve' || (dupeKind === 'ista') === sameOf(g); });
    if (!shownGroups.length) { box.innerHTML = '<p class="muted">Nema takvih duplikata.</p>'; return; }
    dupObserver = window.IntersectionObserver ? new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        dupObserver.unobserve(en.target);
        loadDupImg(en.target);
      });
    }, { rootMargin: '200px' }) : null;
    shownGroups.slice(0, 100).forEach(function (g) {
      var wrap = document.createElement('div');
      wrap.className = 'group';
      var head = document.createElement('div');
      head.className = 'gh';
      head.innerHTML = (sameOf(g) ? '<span class="kind kind-same">u istoj mapi</span> ' : '<span class="kind kind-diff">u različitim mapama</span> ') + esc(S.humanSize(g.size)) + ' · ' + (g.extras.length + 1) + ' kopije' + (g.approx ? ' · <em>vjerojatni duplikat</em>' : '');
      wrap.appendChild(head);
      var row = document.createElement('div');
      row.className = 'pair';
      var grpFiles = [g.keep].concat(g.extras);
      [[g.keep, 'ostaje']].concat(g.extras.map(function (x) { return [x, 'duplikat']; })).forEach(function (pr) {
        var f = pr[0], role = pr[1];
        var card = document.createElement('figure');
        card.className = 'dc ' + (role === 'ostaje' ? 'dc-keep' : 'dc-extra');
        var ph = document.createElement('div');
        ph.className = 'dph';
        ph.innerHTML = f.kind === 'video' ? '<span class="play" aria-hidden="true">▶</span>' : '<span class="pt-ic">' + (f.kind === 'foto' ? '🖼️' : '📄') + '</span>';
        ph._file = f;
        if (f.handle) {
          ph.tabIndex = 0;
          ph.setAttribute('role', 'button');
          ph.setAttribute('aria-label', 'Povećaj ' + baseOf(f.path));
          ph.classList.add('zoomable');
          (function (idx) {
            var open = function () { lb.list = grpFiles; openLb(idx, ph); };
            ph.addEventListener('click', open);
            ph.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
          })(grpFiles.indexOf(f));
        }
        card.appendChild(ph);
        var cap = document.createElement('figcaption');
        cap.innerHTML = '<span class="tag">' + role + '</span><b>' + esc(baseOf(f.path)) + '</b><small>' + esc(dirOf(f.path).replace(/\/$/, '') || '(glavna mapa)') + '</small>';
        card.appendChild(cap);
        row.appendChild(card);
        if (isThumb(f)) { if (dupObserver) dupObserver.observe(ph); else loadDupImg(ph); }
        else if (f.kind === 'video' && f.handle) putThumb(ph, f);
      });
      wrap.appendChild(row);
      box.appendChild(wrap);
    });
    if (shownGroups.length > 100) { var m = document.createElement('p'); m.className = 'muted'; m.textContent = 'Prikazano prvih 100 skupina. Cijeli popis je u CSV-u.'; box.appendChild(m); }
  }

  async function loadDupImg(ph, bucket, fileOverride) {
    try {
      var file = await (fileOverride || ph._file).handle.getFile();
      var url = URL.createObjectURL(file);
      (bucket || dupUrls).push(url);
      var img = document.createElement('img');
      img.alt = '';
      img.decoding = 'async';
      img.src = url;
      img.addEventListener('load', function () { ph.textContent = ''; ph.appendChild(img); });
    } catch (e) { /* ostaje ikona */ }
  }

  function inFolder(row) {
    if (!state.folder) return true;
    return S.folderOf(row.from) === state.folder.key;
  }

  function dirOf(p) { var i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i + 1); }
  function baseOf(p) { return p.slice(p.lastIndexOf('/') + 1); }

  /* Ciljni put za redak: ručno upisano ime ima prednost pred prijedlogom. */
  function effToPath(path) {
    var r = state.planBy[path];
    if (!r || r.action === 'duplikat') return '';
    if (state.edits[path]) return dirOf(path) + state.edits[path];
    return r.action === 'preimenuj' ? r.to : '';
  }

  function selectedPaths() {
    return Object.keys(state.sel).filter(function (p) { return state.sel[p] && effToPath(p) && effToPath(p) !== p; });
  }

  function updateApply() {
    var n = selectedPaths().length;
    var b = $('apply');
    b.textContent = 'Preimenuj označene (' + n + ')';
    b.disabled = n === 0;
    if (state.demo) $('apply-msg').textContent = n ? 'U primjeru se ništa ne preimenuje. Odaberi svoju mapu.' : '';
  }

  function renderPlan() {
    var q = state.query;
    var rows = state.plan.filter(function (r) {
      return (state.filter === 'sve' || r.action === state.filter) && inFolder(r) && kindOk(state.byPath[r.from] || r) &&
        (!q || (r.from + ' ' + (r.to || '')).toLowerCase().indexOf(q) >= 0);
    });
    state.filteredRows = rows;
    Array.prototype.forEach.call(document.querySelectorAll('[data-filter]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-filter') === state.filter ? 'true' : 'false');
    });
    $('folder-chip').hidden = !state.folder;
    if (state.folder) $('folder-chip-name').textContent = 'Mapa: ' + state.folder.name;
    var shown = rows.slice(0, state.shown);
    state.viewRows = shown;
    $('rows').innerHTML = shown.map(function (r, i) {
      var to = effToPath(r.from);
      var edited = !!state.edits[r.from];
      var fileName = baseOf(r.from);
      var ext = S.extOf(fileName);
      var extPart = ext ? '.' + ext : '';
      var cellSel = to ? '<input type="checkbox" class="sel" data-i="' + i + '"' + (state.sel[r.from] ? ' checked' : '') + ' aria-label="Označi za preimenovanje: ' + esc(fileName) + '">' : '';
      var cellNew;
      if (state.editing === r.from) {
        var cur = to ? baseOf(to) : fileName;
        var curBase = extPart && cur.slice(-extPart.length).toLowerCase() === extPart.toLowerCase() ? cur.slice(0, -extPart.length) : cur;
        cellNew = '<input class="nm" data-i="' + i + '" value="' + esc(curBase) + '" aria-label="Novo ime bez nastavka" maxlength="150"><span class="ext">' + esc(extPart) + '</span> ' +
          '<button class="save small" data-i="' + i + '">Spremi</button> <button class="cancel small ghost" data-i="' + i + '">Odustani</button>';
      } else {
        var badge = !edited && r.source === 'ime' ? ' <span class="src src-ime" title="Datum je pročitan iz imena datoteke">datum iz imena</span>' : '';
        var label = to ? esc(baseOf(to)) : '-';
        var btn = '';
        if (r.action !== 'duplikat') btn = ' <button class="edit linklike" data-i="' + i + '">' + (to ? 'uredi ime' : 'upiši ime') + '</button>';
        if (edited) btn += ' <button class="unedit linklike" data-i="' + i + '" title="Vrati prijedlog">vrati</button>';
        cellNew = label + (edited ? ' <span class="src src-izmjena">ručno</span>' : '') + badge + btn;
      }
      var napomena = r.action === 'preimenuj' || edited ? '' : r.note;
      var action = edited ? 'preimenuj' : r.action;
      var pf = state.byPath[r.from], pth = '';
      if (pf && pf.handle && (pf.kind === 'video' || pf.kind === 'foto')) pth = '<button type="button" class="pt" data-p="' + esc(r.from) + '" aria-label="' + (pf.kind === 'video' ? 'Pusti video ' : 'Otvori ') + esc(baseOf(r.from)) + '">' + (pf.kind === 'video' ? '<span class="play" aria-hidden="true">▶</span>' : '<span class="pt-ic">🖼️</span>') + '</button>';
      return '<tr class="' + r.action + '"><td class="c-sel">' + cellSel + '</td><td>' + esc(action) + '</td><td class="c-now">' + pth + '<span>' + esc(r.from) + '</span></td><td>' + cellNew + '</td><td>' + esc(napomena) + '</td></tr>';
    }).join('');
    observeThumbs($('rows'));
    $('more').hidden = rows.length <= state.shown;
    $('count').textContent = state.plan.length ? 'Prikazano ' + shown.length + ' od ' + rows.length : 'Još nema plana. Odaberi mapu na početnoj stranici ili pogledaj primjer.';
    var allSel = rows.length && rows.filter(function (r) { return effToPath(r.from); }).every(function (r) { return state.sel[r.from]; }) && rows.some(function (r) { return effToPath(r.from); });
    $('sel-all').checked = !!allSel;
    updateApply();
    if (state.editing) { var inp = $('rows').querySelector('input.nm'); if (inp) { inp.focus(); inp.select(); } }
  }

  function saveEdit(i) {
    var r = state.viewRows[i];
    if (!r) return;
    var inp = $('rows').querySelector('input.nm[data-i="' + i + '"]');
    var nm = (inp ? inp.value : '').trim();
    var fileName = baseOf(r.from);
    var ext = S.extOf(fileName);
    var msg = '';
    if (!nm) msg = 'Ime ne smije biti prazno.';
    else if (/[\\/:*?"<>|\u0000-\u001f]/.test(nm)) msg = 'Ime ne smije sadržavati znakove \\ / : * ? " < > |';
    else if (nm === '.' || nm === '..') msg = 'To ime nije dopušteno.';
    if (msg) { $('apply-msg').textContent = msg; return; }
    $('apply-msg').textContent = '';
    state.edits[r.from] = nm + (ext ? '.' + ext : '');
    state.sel[r.from] = true;
    state.editing = null;
    renderPlan();
  }

  $('rows').addEventListener('change', function (e) {
    var t = e.target;
    if (!t.classList.contains('sel')) return;
    var r = state.viewRows[+t.getAttribute('data-i')];
    if (r) state.sel[r.from] = t.checked;
    renderPlan();
  });
  $('rows').addEventListener('click', function (e) {
    var pt = e.target.closest ? e.target.closest('.pt') : null;
    if (pt) {
      var media = state.filteredRows.map(function (r) { return state.byPath[r.from]; }).filter(function (f) { return f && f.handle && (f.kind === 'video' || f.kind === 'foto'); });
      var cur = state.byPath[pt.getAttribute('data-p')];
      lb.list = media;
      openLb(Math.max(0, media.indexOf(cur)), pt);
      return;
    }
    var t = e.target.closest ? e.target.closest('button') : null;
    if (!t) return;
    var i = +t.getAttribute('data-i');
    var r = state.viewRows[i];
    if (!r) return;
    if (t.classList.contains('edit')) { state.editing = r.from; renderPlan(); }
    else if (t.classList.contains('save')) saveEdit(i);
    else if (t.classList.contains('cancel')) { state.editing = null; renderPlan(); }
    else if (t.classList.contains('unedit')) { delete state.edits[r.from]; delete state.sel[r.from]; renderPlan(); }
  });
  $('rows').addEventListener('keydown', function (e) {
    var t = e.target;
    if (!t.classList || !t.classList.contains('nm')) return;
    if (e.key === 'Enter') { e.preventDefault(); saveEdit(+t.getAttribute('data-i')); }
    else if (e.key === 'Escape') { state.editing = null; renderPlan(); }
  });
  $('sel-all').addEventListener('change', function () {
    var on = $('sel-all').checked;
    state.filteredRows.forEach(function (r) { if (effToPath(r.from)) state.sel[r.from] = on; });
    renderPlan();
  });

  /* Preimenovanje na mjestu. Koristi samo move(); ništa se nikad ne briše. */
  var cf = $('confirm');
  $('apply').addEventListener('click', function () {
    var paths = selectedPaths();
    if (!paths.length || state.demo) return;
    $('cf-n').textContent = paths.length;
    var list = $('cf-list');
    list.innerHTML = paths.slice(0, 5).map(function (p) { return '<li>' + esc(baseOf(p)) + ' <span aria-hidden="true">→</span> <strong>' + esc(baseOf(effToPath(p))) + '</strong></li>'; }).join('') +
      (paths.length > 5 ? '<li class="muted">…i još ' + (paths.length - 5) + '</li>' : '');
    cf.hidden = false;
    $('cf-go').focus();
  });
  $('cf-cancel').addEventListener('click', function () { cf.hidden = true; });
  document.addEventListener('keydown', function (e) { if (!cf.hidden && e.key === 'Escape') cf.hidden = true; });

  async function nameFree(parent, name) {
    try { await parent.getFileHandle(name); return false; }
    catch (e) { if (e && e.name === 'NotFoundError') { try { await parent.getDirectoryHandle(name); return false; } catch (e2) { return !!(e2 && e2.name === 'NotFoundError'); } } return false; }
  }

  async function ensureWrite() {
    if (!state.roots.length || !state.roots[0].dir.requestPermission) return false;
    try {
      for (var i = 0; i < state.roots.length; i++) {
        if ((await state.roots[i].dir.requestPermission({ mode: 'readwrite' })) !== 'granted') return false;
      }
      return true;
    } catch (e) { return false; }
  }

  $('cf-go').addEventListener('click', async function () {
    var paths = selectedPaths();
    cf.hidden = true;
    if (!paths.length) return;
    var msg = $('apply-msg');
    var first = state.byPath[paths[0]];
    if (!first || typeof first.handle.move !== 'function') { msg.textContent = 'Tvoj preglednik ne podržava preimenovanje na mjestu. Probaj noviji Chrome ili Edge na računalu.'; return; }
    msg.textContent = 'Čekam dopuštenje za pisanje u mapu…';
    if (!(await ensureWrite())) { msg.textContent = 'Dopuštenje za pisanje nije odobreno, pa se ništa nije promijenilo.'; return; }
    var ok = [], skipped = [], stopped = false;
    var stopBtn = $('apply-stop');
    stopBtn.hidden = false;
    stopBtn.onclick = function () { stopped = true; stopBtn.hidden = true; msg.textContent = 'Prekidam nakon trenutne datoteke…'; };
    for (var i = 0; i < paths.length; i++) {
      if (stopped) break;
      var f = state.byPath[paths[i]];
      var neu = baseOf(effToPath(paths[i]));
      msg.textContent = 'Preimenujem… ' + (i + 1) + ' od ' + paths.length + ' (nemoj zatvarati stranicu)';
      try {
        if (!(await nameFree(f.parent, neu))) { skipped.push(f.name + ' (ime ' + neu + ' već postoji)'); continue; }
        var old = f.name;
        await f.handle.move(neu);
        ok.push({ f: f, old: old, neu: neu, oldPath: f.path });
      } catch (e) {
        skipped.push(f.name + ' (' + ((e && e.name) || 'greška') + ')');
      }
    }
    stopBtn.hidden = true;
    ok.forEach(function (c) {
      delete state.sel[c.oldPath];
      delete state.edits[c.oldPath];
      c.f.name = c.neu;
      c.f.path = dirOf(c.oldPath) + c.neu;
    });
    state.lastBatch = ok.length ? ok : state.lastBatch;
    state.editing = null;
    finish(state.rootName);
    show('plan');
    notify((stopped ? 'Prekinuto. ' : '') + 'Preimenovano ' + ok.length + ' od ' + paths.length + '.');
    msg.textContent = (stopped ? 'Prekinuto. ' : '') + 'Preimenovano ' + ok.length + ' od ' + paths.length + '.' + (skipped.length ? ' Preskočeno ' + skipped.length + ': ' + skipped.slice(0, 3).join('; ') + (skipped.length > 3 ? '…' : '') : '');
    $('undo').hidden = !(state.lastBatch && state.lastBatch.length);
    $('log').hidden = $('undo').hidden;
  });

  $('undo').addEventListener('click', async function () {
    var batch = state.lastBatch;
    if (!batch || !batch.length) return;
    var msg = $('apply-msg');
    if (!(await ensureWrite())) { msg.textContent = 'Dopuštenje za pisanje nije odobreno, pa se ništa nije promijenilo.'; return; }
    var back = 0, skipped = 0;
    for (var i = batch.length - 1; i >= 0; i--) {
      var c = batch[i];
      try {
        if (!(await nameFree(c.f.parent, c.old))) { skipped++; continue; }
        await c.f.handle.move(c.old);
        c.f.name = c.old;
        c.f.path = c.oldPath;
        back++;
      } catch (e) { skipped++; }
    }
    state.lastBatch = null;
    $('undo').hidden = true;
    $('log').hidden = true;
    finish(state.rootName);
    show('plan');
    notify('Vraćeno ' + back + ' imena.');
    msg.textContent = 'Vraćeno ' + back + ' imena' + (skipped ? ', preskočeno ' + skipped : '') + '.';
  });

  $('log').addEventListener('click', function () {
    var rows = (state.lastBatch || []).map(function (c) { return { from: c.oldPath, to: dirOf(c.oldPath) + c.neu, action: 'preimenovano', note: '', size: c.f.size, kind: c.f.kind }; });
    if (!rows.length) return;
    var blob = new Blob([S.planToCsv(rows)], { type: 'text/csv;charset=utf-8' });
    var link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'spomenar-preimenovano.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
  });

  var PALETTE = [
    ['#f7d98a', '#fdf0c8'], ['#a9d3a0', '#e3f1df'], ['#c7b0ec', '#eee6fa'], ['#8cc7e8', '#def0fa'],
    ['#f5b08a', '#fde8dc'], ['#f4a3b6', '#fde0e6'], ['#8ccfdc', '#def2f5']
  ];
  var THUMB_OK = /^(jpe?g|png|webp|gif)$/;

  function renderQuick() {
    var box = $('quick');
    box.innerHTML = '';
    state.folders.forEach(function (g, i) {
      var c = PALETTE[i % PALETTE.length];
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'qf';
      b.style.setProperty('--bg', c[1]);
      b.style.setProperty('--f1', c[0]);
      b.style.setProperty('--f2', c[1] === '#fdf0c8' ? '#fbe6a6' : c[0]);
      b.innerHTML = '<svg aria-hidden="true"><use href="#i-folder-big"/></svg><b>' + esc(g.name) + '</b><small>' + esc(g.count + ' datoteka · ' + S.humanSize(g.size)) + '</small><small class="kinds">' + esc(kindText(g.kinds)) + '</small>';
      b.addEventListener('click', function () { state.folder = g; state.shown = ROWS_STEP; renderPlan(); show('plan'); });
      var w = document.createElement('div');
      w.className = 'qw';
      w.appendChild(b);
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'qx';
      x.textContent = '×';
      x.title = 'Ne želim srediti ovu mapu (ništa se ne briše s diska)';
      x.setAttribute('aria-label', 'Makni mapu ' + g.name + ' iz Spomenara, ništa se ne briše s diska');
      x.addEventListener('click', function () { removeFolder(g); });
      w.appendChild(x);
      box.appendChild(w);
    });
  }

  /* Miče mapu samo iz Spomenara (ne dira ništa na disku). */
  function removeFolder(g) {
    state.files = state.files.filter(function (f) { return S.folderOf(f.path) !== g.key; });
    state.sel = {}; state.edits = {}; state.editing = null; state.folder = null;
    if (!state.files.length) { location.reload(); return; }
    if (state.roots.length > 1) {
      state.roots = state.roots.filter(function (r) { return state.files.some(function (f) { return f.path.indexOf(r.name + '/') === 0; }); });
      state.rootName = state.roots.map(function (r) { return r.name; }).join(', ');
    }
    finish(state.rootName);
  }

  /* Fotografije: prikaz (mreža/popis), filter i poredak. Ništa se ne mijenja na disku. */
  var pv = { view: 'grid', kind: 'sve', year: '', sort: '' };
  function photoView(list) {
    var out = state.files.filter(function (f) {
      if (gk === 'sve') return f.kind === 'foto' || f.kind === 'video';
      return kindOk(f);
    });
    if (pv.year) out = out.filter(function (f) { return f.date && String(f.date.y) === pv.year; });
    var key = function (f) { return f.date ? f.date.y * 10000 + f.date.m * 100 + f.date.d : null; };
    if (pv.sort === 'name') out.sort(function (x, y) { return x.name.localeCompare(y.name, 'hr', { numeric: true }); });
    if (pv.sort === 'new' || pv.sort === 'old') {
      var dir = pv.sort === 'new' ? -1 : 1;
      out.sort(function (x, y) {
        var kx = key(x), ky = key(y);
        if (kx === null && ky === null) return 0;
        if (kx === null) return 1;
        if (ky === null) return -1;
        return (kx - ky) * dir;
      });
    }
    return out;
  }
  function fillYears() {
    var ys = {};
    state.files.forEach(function (f) { if (f.date && (gk === 'sve' ? (f.kind === 'foto' || f.kind === 'video') : kindOk(f))) ys[f.date.y] = 1; });
    var sel = $('py'), cur = pv.year;
    sel.innerHTML = '<option value="">Sve godine</option>' + Object.keys(ys).sort(function (a, b) { return b - a; }).map(function (y) { return '<option value="' + y + '">' + y + '</option>'; }).join('');
    sel.value = cur;
  }
  function redrawPhotos() {
    $('pf-dot').hidden = !pv.year;
    state.gridShown = GRID_STEP;
    renderGrid('grid-all', state.gridShown, true);
    updateTrashBar();
  }
  function notify(text) {
    var t = new Date();
    var when = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2);
    var box = $('bell-text');
    if (!box.getAttribute('data-has')) { box.textContent = ''; box.setAttribute('data-has', '1'); }
    box.insertAdjacentHTML('afterbegin', '<span class="nt">' + esc(when + ' · ' + text) + '</span>');
    $('bell-dot').hidden = false;
  }
  var openPop = null;
  function wirePop(btnId, popId) {
    var b = $(btnId), p = $(popId);
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var willOpen = p.hidden;
      closePops();
      if (willOpen) { p.hidden = false; b.setAttribute('aria-expanded', 'true'); openPop = [b, p]; if (btnId === 'bell') $('bell-dot').hidden = true; }
    });
    p.addEventListener('click', function (e) { e.stopPropagation(); });
  }
  function closePops() {
    if (openPop) { openPop[1].hidden = true; openPop[0].setAttribute('aria-expanded', 'false'); openPop = null; }
  }
  document.addEventListener('click', closePops);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePops(); });
  wirePop('bell', 'bell-pop'); wirePop('prof', 'prof-pop'); wirePop('pf-btn', 'pf-pop'); wirePop('ps-btn', 'ps-pop');
  Array.prototype.forEach.call(document.querySelectorAll('[data-pv]'), function (b) {
    b.addEventListener('click', function () {
      pv.view = b.getAttribute('data-pv');
      Array.prototype.forEach.call(document.querySelectorAll('[data-pv]'), function (x) { x.classList.toggle('on', x === b); });
      redrawPhotos();
    });
  });
  Array.prototype.forEach.call(document.querySelectorAll('input[name="ps"]'), function (r) { r.addEventListener('change', function () { pv.sort = r.value; redrawPhotos(); }); });
  $('py').addEventListener('change', function () { pv.year = $('py').value; redrawPhotos(); });

  var selCfgs = {};
  function renderGrid(id, limit, withCount, listArg) {
    var box = $(id);
    (gridUrls[id] || []).forEach(function (u) { URL.revokeObjectURL(u); });
    gridUrls[id] = [];
    box.innerHTML = '';
    var photos = listArg || state.files.filter(function (f) { return f.kind === 'foto'; });
    if (withCount) photos = photoView(photos);
    box.classList.toggle('list', !!withCount && pv.view === 'list');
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
      var meta = document.createElement('span');
      meta.className = 'cell-meta';
      meta.textContent = S.folderOf(f.path) + (f.date ? ' · ' + f.date.d + '. ' + f.date.m + '. ' + f.date.y + '.' : '') + ' · ' + S.humanSize(f.size);
      fig.appendChild(meta);
      fig.tabIndex = 0;
      fig.setAttribute('role', 'button');
      fig.setAttribute('aria-label', 'Otvori ' + f.name);
      var openIt = function () { lb.list = photos; openLb(i, fig); };
      fig.addEventListener('click', openIt);
      fig.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openIt(); } });
      var selCfg = selCfgs[id];
      if (selCfg) {
        var cb = document.createElement('input');
        cb.type = 'checkbox'; cb.className = 'cp-sel'; cb.checked = !!selCfg.sel[selCfg.key(f)];
        cb.setAttribute('aria-label', 'Označi ' + f.name);
        cb.addEventListener('click', function (e) { e.stopPropagation(); });
        cb.addEventListener('keydown', function (e) { e.stopPropagation(); });
        cb.addEventListener('change', function () { selCfg.sel[selCfg.key(f)] = cb.checked; selCfg.on(); });
        fig.appendChild(cb);
      }
      box.appendChild(fig);
      if (f.kind === 'video') { var pl0 = document.createElement('span'); pl0.className = 'play'; pl0.setAttribute('aria-hidden', 'true'); pl0.textContent = '▶'; fig.insertBefore(pl0, cap); }
      else if (f.kind !== 'foto') { var ic = document.createElement('span'); ic.className = 'cell-ic'; ic.textContent = '📄'; fig.insertBefore(ic, cap); }
      if (f.kind === 'video' && f.handle) putThumb(fig, f);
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


  /* Kanta: fotke se ne brišu, nego se prebacuju u mapu _Spomenar_kanta unutar iste mape, a odande ih se može vratiti. */
  function rootInfo(f) {
    var parts = f.path.split('/');
    var root = state.roots[0];
    if (state.roots.length > 1) { var nm = parts.shift(); root = state.roots.filter(function (r) { return r.name === nm; })[0]; }
    var name = parts.pop();
    return { root: root, dirs: parts, name: name };
  }
  async function dirAt(base, parts, create) {
    var d = base;
    for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i], { create: !!create });
    return d;
  }
  async function moveInto(handle, srcParent, destDir, wantName) {
    var nm = wantName, n = 2;
    var dot = wantName.lastIndexOf('.'), stem = dot > 0 ? wantName.slice(0, dot) : wantName, ext = dot > 0 ? wantName.slice(dot) : '';
    while (!(await nameFree(destDir, nm))) nm = stem + '_' + (n++) + ext;
    if (typeof handle.move === 'function') {
      try { await handle.move(destDir, nm); return nm; } catch (e) { if (!(e && (e.name === 'TypeError' || e.name === 'NotSupportedError' || e.name === 'InvalidModificationError'))) throw e; }
    }
    /* Rezervno: kopiraj, provjeri veličinu, pa tek onda makni original. */
    var file = await handle.getFile();
    var fh = await destDir.getFileHandle(nm, { create: true });
    var w = await fh.createWritable();
    await file.stream().pipeTo(w);
    var back = await fh.getFile();
    if (back.size !== file.size) throw new Error('kopija nije potpuna');
    await srcParent.removeEntry(handle.name);
    return nm;
  }
  var tsel = {}, selMode = false;
  function photoSelList() { return photoView(state.files); }
  function updateTrashBar() {
    var bar = $('trashbar');
    bar.hidden = !selMode;
    $('p-sel').setAttribute('aria-pressed', selMode ? 'true' : 'false');
    $('p-sel').classList.toggle('on', selMode);
    if (!selMode) { bar.innerHTML = ''; return; }
    var all = photoSelList();
    var chosen = function () { return all.filter(function (f) { return tsel[f.path]; }); };
    bar.innerHTML = '';
    var msg = document.createElement('p'); msg.className = 'muted copymsg'; msg.setAttribute('aria-live', 'polite');
    var mk = function (t, cls) { var b = document.createElement('button'); b.type = 'button'; b.textContent = t; if (cls) b.className = cls; return b; };
    var bAll = mk('Označi sve (' + all.length + ')'), bNone = mk('Poništi odabir');
    var n = chosen().length;
    var go = mk('U kantu (' + n + ')', 'primary'); go.disabled = n === 0;
    var ok = mk('Da, prebaci u kantu', 'primary'), no = mk('Odustani');
    ok.hidden = true; no.hidden = true;
    function repaint() { Array.prototype.forEach.call($('grid-all').querySelectorAll('figure'), function (fg, i) { var c = fg.querySelector('.cp-sel'); var f = all[i]; if (c && f) c.checked = !!tsel[f.path]; }); }
    function relabel() { var k = chosen().length; go.textContent = 'U kantu (' + k + ')'; go.disabled = k === 0; }
    selCfgs['grid-all'].on = relabel;
    bAll.addEventListener('click', function () { all.forEach(function (f) { tsel[f.path] = true; }); repaint(); relabel(); });
    bNone.addEventListener('click', function () { Object.keys(tsel).forEach(function (k) { delete tsel[k]; }); repaint(); relabel(); });
    go.addEventListener('click', function () {
      go.hidden = true; ok.hidden = false; no.hidden = false;
      msg.textContent = 'Prebacit će se ' + chosen().length + ' datoteka u mapu ' + TRASH + ' unutar tvoje mape. Ništa se ne briše zauvijek, a vratiti ih možeš u izborniku Kanta.';
    });
    no.addEventListener('click', function () { go.hidden = false; ok.hidden = true; no.hidden = true; msg.textContent = ''; });
    ok.addEventListener('click', async function () {
      ok.hidden = true; no.hidden = true;
      var list = chosen();
      msg.textContent = 'Čekam dopuštenje za pisanje…';
      if (!(await ensureWrite())) { msg.textContent = 'Dopuštenje za pisanje nije odobreno, pa se ništa nije dogodilo.'; go.hidden = false; return; }
      var done = 0, failed = [];
      for (var i = 0; i < list.length; i++) {
        var f = list[i], info = rootInfo(f);
        msg.textContent = 'Prebacujem ' + (i + 1) + ' od ' + list.length + '…';
        try {
          var td = await dirAt(await info.root.dir.getDirectoryHandle(TRASH, { create: true }), info.dirs, true);
          await moveInto(f.handle, f.parent, td, info.name);
          done++; delete tsel[f.path];
        } catch (e) { failed.push(f.name); }
      }
      msg.textContent = 'U kantu prebačeno: ' + done + ' od ' + list.length + '.' + (failed.length ? ' Nije uspjelo: ' + failed.slice(0, 5).join(', ') + (failed.length > 5 ? ' i još ' + (failed.length - 5) : '') + '.' : '') + ' Osvježavam…';
      notify('U kantu prebačeno ' + done + ' datoteka.');
      await refresh();
      if (!$('view-photos').hidden) { fillYears(); redrawPhotos(); }
      msg.textContent = 'U kantu prebačeno: ' + done + ' od ' + list.length + '.' + (failed.length ? ' Nije uspjelo: ' + failed.slice(0, 5).join(', ') + '.' : '') + ' Vratiti ih možeš u izborniku Kanta.';
      var m3 = $('trashbar').querySelector('.copymsg'); if (m3) m3.textContent = msg.textContent;
    });
    bar.appendChild(bAll); bar.appendChild(bNone); bar.appendChild(go); bar.appendChild(ok); bar.appendChild(no); bar.appendChild(msg);
  }
  $('p-sel').addEventListener('click', function () {
    selMode = !selMode;
    Object.keys(tsel).forEach(function (k) { delete tsel[k]; });
    if (selMode) selCfgs['grid-all'] = { sel: tsel, key: function (f) { return f.path; }, on: function () {} }; else delete selCfgs['grid-all'];
    redrawPhotos();
  });

  var trashItems = [], trashSel = {};
  async function scanTrash(dir, parts, ri, out) {
    for await (var e of dir.values()) {
      if (e.kind === 'directory') { await scanTrash(e, parts.concat([e.name]), ri, out); continue; }
      try {
        var file = await e.getFile();
        out.push({ path: (state.roots.length > 1 ? state.roots[ri].name + '/' : '') + parts.concat([e.name]).join('/'), name: e.name, size: file.size, kind: S.classify(e.name), date: null, handle: e, parent: dir, ri: ri, dirs: parts });
      } catch (er) { /* preskoči */ }
    }
  }
  async function renderTrash() {
    var box = $('trash-grid'), bar = $('trash-bar');
    box.innerHTML = ''; bar.innerHTML = '';
    if (!state.roots.length) { box.innerHTML = '<p class="muted">Još nema podataka. Odaberi mapu na Početnoj.</p>'; $('trash-count').textContent = ''; return; }
    box.innerHTML = '<p class="muted">Tražim…</p>';
    trashItems = []; Object.keys(trashSel).forEach(function (k) { delete trashSel[k]; });
    for (var ri = 0; ri < state.roots.length; ri++) {
      try { var td = await state.roots[ri].dir.getDirectoryHandle(TRASH); await scanTrash(td, [], ri, trashItems); } catch (e) { /* nema kante */ }
    }
    $('trash-count').textContent = trashItems.length ? '· ' + trashItems.length : '';
    if (!trashItems.length) { box.innerHTML = '<p class="muted">Kanta je prazna.</p>'; return; }
    selCfgs['trash-grid'] = { sel: trashSel, key: function (f) { return f.path; }, on: function () { relabel(); } };
    renderGrid('trash-grid', 120, false, trashItems);
    var mk = function (t, cls) { var b = document.createElement('button'); b.type = 'button'; b.textContent = t; if (cls) b.className = cls; return b; };
    var bAll = mk('Označi sve (' + trashItems.length + ')'), bNone = mk('Poništi odabir'), go = mk('Vrati označene (0)', 'primary');
    var msg = document.createElement('p'); msg.className = 'muted copymsg'; msg.setAttribute('aria-live', 'polite');
    var chosen = function () { return trashItems.filter(function (f) { return trashSel[f.path]; }); };
    function repaint() { Array.prototype.forEach.call(box.querySelectorAll('figure'), function (fg, i) { var c = fg.querySelector('.cp-sel'); if (c && trashItems[i]) c.checked = !!trashSel[trashItems[i].path]; }); }
    function relabel() { var k = chosen().length; go.textContent = 'Vrati označene (' + k + ')'; go.disabled = k === 0; }
    go.disabled = true;
    bAll.addEventListener('click', function () { trashItems.forEach(function (f) { trashSel[f.path] = true; }); repaint(); relabel(); });
    bNone.addEventListener('click', function () { Object.keys(trashSel).forEach(function (k) { delete trashSel[k]; }); repaint(); relabel(); });
    go.addEventListener('click', async function () {
      var list = chosen();
      msg.textContent = 'Čekam dopuštenje za pisanje…';
      if (!(await ensureWrite())) { msg.textContent = 'Dopuštenje za pisanje nije odobreno, pa se ništa nije dogodilo.'; return; }
      var done = 0, failed = [];
      for (var i = 0; i < list.length; i++) {
        var f = list[i];
        msg.textContent = 'Vraćam ' + (i + 1) + ' od ' + list.length + '…';
        try {
          var dest = await dirAt(state.roots[f.ri].dir, f.dirs, true);
          await moveInto(f.handle, f.parent, dest, f.name);
          done++;
        } catch (e) { failed.push(f.name); }
      }
      notify('Vraćeno iz kante: ' + done + ' datoteka.');
      await refresh();
      await renderTrash();
      var m2 = $('trash-bar'); var p = document.createElement('p'); p.className = 'muted copymsg';
      p.textContent = 'Vraćeno ' + done + ' od ' + list.length + ' na staro mjesto.' + (failed.length ? ' Nije uspjelo: ' + failed.slice(0, 5).join(', ') + '.' : '');
      m2.appendChild(p);
    });
    bar.appendChild(bAll); bar.appendChild(bNone); bar.appendChild(go); bar.appendChild(msg);
  }

  /* Dokumenti po kategorijama: prijedlog prema nazivu datoteke i mape. */
  var DOC_CATS = [
    { id: 'osobni', name: 'Osobni dokumenti', icon: 'i-idcard', cls: 'env-yellow', re: /osobn|putovnic|vozack|iskaznic|oib|rodni|domovnic|prebivalis|id[_ .-]?kart|passport|licence/ },
    { id: 'obrazovanje', name: 'Obrazovanje', icon: 'i-cap', cls: 'env-peach', re: /diplom|svjedodzb|skol|fakultet|indeks|upis|certifikat|tecaj|kolegij|ocjen|seminar|radionic/ },
    { id: 'zdravlje', name: 'Zdravlje', icon: 'i-pulse', cls: 'env-pink', re: /nalaz|recept|zdravlj|hzzo|bolnic|lijecni|cijepljen|uputnic|ordinacij|doktor|pregled/ },
    { id: 'putovanja', name: 'Putovanja', icon: 'i-plane', cls: 'env-lilac', re: /putovanj|karta|ulaznic|rezervacij|smjestaj|booking|ljetovanj|avion|itiner|boarding|ticket|airbnb|vize?\b|viza/ },
    { id: 'racuni', name: 'Važni računi', icon: 'i-receipt', cls: 'env-green', re: /racun|uplatnic|placanj|rata\b|kredit|osiguranj|polica|struj|plin|najam|porez|banka|ugovor|hep\b|vodovod/ },
    { id: 'ostalo', name: 'Ostalo', icon: 'i-box', cls: 'env-yellow2', re: null }
  ];
  function plain(t) { return String(t).toLowerCase().replace(/[čć]/g, 'c').replace(/š/g, 's').replace(/ž/g, 'z').replace(/đ/g, 'd'); }
  function docCategory(f) {
    var t = plain(f.path);
    for (var i = 0; i < DOC_CATS.length - 1; i++) if (DOC_CATS[i].re.test(t)) return DOC_CATS[i].id;
    return 'ostalo';
  }
  var docsOpen = null;
  function renderDocs() {
    var docs = state.files.filter(function (f) { return (f.kind === 'dokument' || f.kind === 'ostalo') && kindOk(f); });
    $('docs-empty').hidden = state.files.length > 0;
    $('docs-hint').hidden = !docs.length;
    var box = $('docs-grid');
    box.innerHTML = '';
    var by = {};
    docs.forEach(function (f) { (by[docCategory(f)] = by[docCategory(f)] || []).push(f); });
    if (!state.files.length) { $('docs-list').hidden = true; return; }
    DOC_CATS.forEach(function (c) {
      var n = (by[c.id] || []).length;
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'env ' + c.cls + (docsOpen === c.id ? ' on' : '');
      b.innerHTML = '<span class="sheets" aria-hidden="true"></span><span class="pocket"></span><svg class="eicon" aria-hidden="true"><use href="#' + c.icon + '"/></svg><b>' + esc(c.name) + '</b><span class="ecount">(' + n + ')</span>';
      b.addEventListener('click', function () { docsOpen = docsOpen === c.id ? null : c.id; renderDocs(); var l = $('docs-list'); if (docsOpen && l.scrollIntoView) l.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
      box.appendChild(b);
    });
    var list = $('docs-list');
    if (!docsOpen) { list.hidden = true; return; }
    var cat = DOC_CATS.filter(function (c) { return c.id === docsOpen; })[0];
    var items = (by[docsOpen] || []).slice().sort(function (a, b) { return a.path < b.path ? -1 : 1; });
    list.hidden = false;
    list.innerHTML = '<h3>' + esc(cat.name) + ' <small>· ' + items.length + '</small></h3>' + (items.length ? '<ul class="dlist">' + items.slice(0, 200).map(function (f) {
      return '<li><b>' + esc(baseOf(f.path)) + '</b><small>' + esc((dirOf(f.path).replace(/\/$/, '') || '(glavna mapa)') + ' · ' + S.humanSize(f.size)) + '</small></li>';
    }).join('') + '</ul>' + (items.length > 200 ? '<p class="muted">Prikazano prvih 200.</p>' : '') : '<p class="muted">Ništa u ovoj kategoriji.</p>');
  }

  /* Vremenska crta: godine i mjeseci, najnovije prvo. */
  var MJESECI = ['siječanj', 'veljača', 'ožujak', 'travanj', 'svibanj', 'lipanj', 'srpanj', 'kolovoz', 'rujan', 'listopad', 'studeni', 'prosinac'];
  var tlUrls = [];
  var tlObserver = null;
  $('tl-mod').addEventListener('change', renderTimeline);

  var YEAR_CLS = ['y-yellow', 'y-lilac', 'y-mint', 'y-peach'];
  function renderTimeline() {
    tlUrls.forEach(function (u) { URL.revokeObjectURL(u); });
    tlUrls = [];
    if (tlObserver) tlObserver.disconnect();
    var body = $('tl-body'), yearsBar = $('tl-years');
    body.innerHTML = ''; yearsBar.innerHTML = '';
    var withMod = $('tl-mod').checked;
    var media = state.files.filter(function (f) { return (f.kind === 'foto' || f.kind === 'video') && kindOk(f); });
    if (!media.length && state.files.length) { body.innerHTML = '<p class="muted">' + (gk === 'doc' ? 'Vremenska crta prikazuje fotografije i videe. Odaberi Sve, Fotografije ili Videi gore.' : 'Nema takvih datoteka.') + '</p>'; return; }
    if (!media.length) { body.innerHTML = '<p class="muted">Još nema podataka. Odaberi mapu na Početnoj.</p>'; return; }
    var dated = 0, undated = 0, byYM = {};
    media.forEach(function (f) {
      var ok = f.date && (S.knownCaptureDate(f) || withMod);
      if (!ok) { undated++; return; }
      dated++;
      var key = f.date.y * 100 + f.date.m;
      (byYM[key] = byYM[key] || []).push(f);
    });
    tlObserver = window.IntersectionObserver ? new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        tlObserver.unobserve(en.target);
        en.target._fill();
      });
    }, { rootMargin: '300px' }) : null;
    var keys = Object.keys(byYM).map(Number).sort(function (a, b) { return b - a; });
    var line = document.createElement('div');
    line.className = 'tl-line';
    var lastYear = null, yi = -1, yearTotals = {};
    keys.forEach(function (k) { var y = Math.floor(k / 100); yearTotals[y] = (yearTotals[y] || 0) + byYM[k].length; });
    keys.forEach(function (k) {
      var y = Math.floor(k / 100), m = k % 100;
      if (y !== lastYear) {
        lastYear = y; yi++;
        var jump = document.createElement('a');
        jump.href = '#tl-y' + y; jump.className = 'chip'; jump.textContent = y + ' · ' + yearTotals[y];
        jump.addEventListener('click', function (e) { e.preventDefault(); var t = document.getElementById('tl-y' + y); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        yearsBar.appendChild(jump);
        var yl = document.createElement('div');
        yl.className = 'tl-yl ' + YEAR_CLS[yi % YEAR_CLS.length];
        yl.id = 'tl-y' + y;
        yl.innerHTML = '<span class="dot"></span><span class="ribbon">' + y + '.</span>';
        line.appendChild(yl);
      }
      var list = byYM[k].slice().sort(function (a, b) { return (a.date.d - b.date.d) || (a.date.hh - b.date.hh) || (a.date.mm - b.date.mm) || (a.path < b.path ? -1 : 1); });
      var folderCount = {};
      list.forEach(function (f) { var fo = S.folderOf(f.path) || state.rootName; folderCount[fo] = (folderCount[fo] || 0) + 1; });
      var top = Object.keys(folderCount).sort(function (a, b) { return folderCount[b] - folderCount[a]; })[0];
      var nFoto = list.filter(function (f) { return f.kind === 'foto'; }).length, nVid = list.length - nFoto;
      var stat = [];
      if (nFoto) stat.push(nFoto + ' ' + (nFoto === 1 ? 'fotografija' : 'fotografija'));
      if (nVid) stat.push(nVid + ' ' + (nVid === 1 ? 'video' : 'videa'));
      var card = document.createElement('div');
      card.className = 'tl-card ' + YEAR_CLS[yi % YEAR_CLS.length];
      var head = document.createElement('button');
      head.type = 'button';
      head.className = 'tl-head';
      var th = document.createElement('span');
      th.className = 'tl-th';
      var cover = list.filter(isThumb)[0];
      th.innerHTML = list[0].kind === 'video' ? '<span class="play" aria-hidden="true">▶</span>' : '🖼️';
      var info = document.createElement('span');
      info.className = 'tl-info';
      info.innerHTML = '<b>' + esc(niceName(top)) + '</b><small>' + esc(MJESECI[m - 1] + ' ' + y + '.') + '</small><span class="tl-stat">▣ ' + esc(stat.join(' · ')) + '</span>';
      head.appendChild(th); head.appendChild(info);
      card.appendChild(head);
      var row = document.createElement('div');
      row.className = 'tl-row';
      row.hidden = true;
      card.appendChild(row);
      var shown = 0, STEP = 24, more = null;
      function fill() {
        var next = list.slice(shown, shown + STEP);
        next.forEach(function (f, j) {
          var idx = shown + j;
          var cell = document.createElement('div');
          cell.className = 'tl-cell';
          cell.title = f.path + ' · ' + f.date.d + '. ' + f.date.m + '. ' + f.date.y + '.';
          if (isThumb(f)) cell.classList.add('zoomable');
          if (f.kind === 'video') cell.innerHTML = '<span class="play" aria-hidden="true">▶</span>'; else cell.textContent = '🖼️';
          cell._file = f;
          cell.tabIndex = 0;
          cell.setAttribute('role', 'button');
          cell.setAttribute('aria-label', 'Otvori ' + f.name);
          var open = function () { lb.list = list; openLb(idx, cell); };
          cell.addEventListener('click', open);
          cell.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
          row.appendChild(cell);
          if (isThumb(f)) loadDupImg(cell, tlUrls); else if (f.kind === 'video' && f.handle) putThumb(cell, f);
        });
        shown += next.length;
        if (more) more.remove();
        if (shown < list.length) {
          more = document.createElement('button');
          more.className = 'ghost'; more.type = 'button';
          more.textContent = 'Prikaži još (' + (list.length - shown) + ')';
          more.addEventListener('click', fill);
          card.appendChild(more);
        } else more = null;
      }
      var opened = false;
      head.addEventListener('click', function () {
        row.hidden = !row.hidden;
        card.classList.toggle('open', !row.hidden);
        if (!opened) { opened = true; fill(); }
        if (more) more.hidden = row.hidden;
      });
      // naslovna sličica odmah (lazy)
      card._cover = function () { if (cover) loadDupImg(th, tlUrls, cover); };
      card._file = cover;
      th._file = cover;
      if (tlObserver) { th._fill = null; card._fill = card._cover; tlObserver.observe(card); } else if (cover) loadDupImg(th, tlUrls);
      line.appendChild(card);
    });
    body.appendChild(line);
    if (!dated) body.innerHTML = '<p class="muted">Nijedna datoteka nema poznat datum snimanja. Uključi datum izmjene iznad da ih ipak vidiš.</p>';
    if (undated) {
      var u = document.createElement('p');
      u.className = 'muted';
      u.textContent = 'Bez datuma: ' + undated + ' datoteka (nisu na crti).';
      body.appendChild(u);
    }
  }

  /* Pregled fotografije preko cijelog ekrana s listanjem */
  var lb = { i: -1, url: null, opener: null, token: 0, list: null };
  var lbEl = $('lb'), lbImg = $('lb-img'), lbVid = $('lb-video'), lbFall = $('lb-fallback'), lbCap = $('lb-cap');
  function stopVid() { try { lbVid.pause(); } catch (e) { /* nema */ } lbVid.removeAttribute('src'); lbVid.hidden = true; try { lbVid.load(); } catch (e2) { /* nema */ } }

  function photoList() { if (lb.list) return lb.list; return state.files.filter(function (f) { return f.kind === 'foto'; }); }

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
    lb.list = null;
    if (lb.url) { URL.revokeObjectURL(lb.url); lb.url = null; }
    lbImg.removeAttribute('src');
    stopVid();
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
    stopVid();
    if (lb.url) { URL.revokeObjectURL(lb.url); lb.url = null; }
    if (f.kind === 'video' && f.handle) {
      f.handle.getFile().then(function (file) {
        if (my !== lb.token) return;
        lb.url = URL.createObjectURL(file);
        lbVid.onerror = function () { lbVid.hidden = true; lbFall.textContent = 'Preglednik ne može reproducirati ovaj video (format .' + S.extOf(f.name) + ').'; lbFall.hidden = false; };
        lbVid.src = lb.url;
        lbVid.hidden = false;
      }).catch(function () { if (my !== lb.token) return; lbFall.textContent = 'Ne mogu otvoriti ovu datoteku.'; lbFall.hidden = false; });
    } else if (f.handle && THUMB_OK.test(S.extOf(f.name))) {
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
