/* Spomenar: logika bez ikakvog pristupa datotekama.
   Ništa u ovoj datoteci ne briše, ne premješta i ne mijenja datoteke. */
(function (root) {
  'use strict';

  var PHOTO = ['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'bmp', 'tif', 'tiff', 'dng', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'orf', 'rw2'];
  var VIDEO = ['mp4', 'mov', 'm4v', 'avi', 'mkv', 'wmv', '3gp', 'mts', 'm2ts', 'webm'];
  var DOC = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'rtf', 'odt', 'ods', 'csv', 'md', 'epub'];
  var IGNORE = ['.ds_store', 'thumbs.db', 'desktop.ini'];

  function extOf(name) {
    var i = name.lastIndexOf('.');
    return i > 0 ? name.slice(i + 1).toLowerCase() : '';
  }

  function classify(name) {
    var e = extOf(name);
    if (PHOTO.indexOf(e) >= 0) return 'foto';
    if (VIDEO.indexOf(e) >= 0) return 'video';
    if (DOC.indexOf(e) >= 0) return 'dokument';
    return 'ostalo';
  }

  function isIgnored(name) {
    return IGNORE.indexOf(name.toLowerCase()) >= 0;
  }

  function pad(n, w) {
    n = String(n);
    while (n.length < (w || 2)) n = '0' + n;
    return n;
  }

  function validDate(y, m, d) {
    if (y < 1990 || y > 2100) return false;
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /* Čita DateTimeOriginal iz JPEG EXIF-a. Prima ArrayBuffer (prvih ~256 KB je dovoljno).
     Vraća {y,m,d,hh,mm,ss} ili null. */
  function parseExifDate(buf) {
    try {
      var v = new DataView(buf);
      if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null;
      var off = 2;
      while (off + 4 < v.byteLength) {
        if (v.getUint8(off) !== 0xFF) return null;
        var marker = v.getUint8(off + 1);
        if (marker === 0xDA || marker === 0xD9) return null;
        var len = v.getUint16(off + 2);
        if (marker === 0xE1 && v.getUint32(off + 4) === 0x45786966 && v.getUint16(off + 8) === 0) {
          return readTiff(v, off + 10, off + 2 + len);
        }
        off += 2 + len;
      }
    } catch (e) { /* oštećena datoteka: nema datuma */ }
    return null;
  }

  function readTiff(v, base, end) {
    var little = v.getUint16(base) === 0x4949;
    if (!little && v.getUint16(base) !== 0x4D4D) return null;
    function u16(o) { return v.getUint16(o, little); }
    function u32(o) { return v.getUint32(o, little); }
    function ascii(o, n) {
      var s = '';
      for (var i = 0; i < n; i++) {
        var c = v.getUint8(o + i);
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      return s;
    }
    function scan(ifdOff, wanted) {
      var out = {};
      var p = base + ifdOff;
      if (p + 2 > end) return out;
      var n = u16(p);
      for (var i = 0; i < n; i++) {
        var e = p + 2 + i * 12;
        if (e + 12 > end) break;
        var tag = u16(e);
        if (wanted.indexOf(tag) < 0) continue;
        var type = u16(e + 2), count = u32(e + 4);
        if (type === 2 && count >= 19) {
          var vo = count > 4 ? base + u32(e + 8) : e + 8;
          out[tag] = ascii(vo, count);
        } else if (tag === 0x8769) {
          out[tag] = u32(e + 8);
        }
      }
      return out;
    }
    var ifd0 = scan(u32(base + 4), [0x0132, 0x8769]);
    var exifOff = ifd0[0x8769];
    var str = null;
    if (exifOff !== undefined) {
      var ex = scan(exifOff, [0x9003, 0x9004]);
      str = ex[0x9003] || ex[0x9004] || null;
    }
    if (!str) str = ifd0[0x0132] || null;
    return parseExifString(str);
  }

  function parseExifString(s) {
    if (!s) return null;
    var m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(s);
    if (!m) return null;
    var r = { y: +m[1], m: +m[2], d: +m[3], hh: +m[4], mm: +m[5], ss: +m[6] };
    return validDate(r.y, r.m, r.d) ? r : null;
  }

  /* Datum iz imena, npr. IMG_20230326_104600.jpg ili 2023-03-26 izlet.jpg */
  function dateFromName(name) {
    var m = /(?:^|[^0-9])((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[-_. T]?([01]\d|2[0-3])([0-5]\d)([0-5]\d))?(?:[^0-9]|$)/.exec(name);
    if (!m) return null;
    var r = { y: +m[1], m: +m[2], d: +m[3], hh: m[4] ? +m[4] : 0, mm: m[5] ? +m[5] : 0, ss: m[6] ? +m[6] : 0 };
    return validDate(r.y, r.m, r.d) ? r : null;
  }

  function dateFromMillis(ms) {
    var d = new Date(ms);
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), hh: d.getHours(), mm: d.getMinutes(), ss: d.getSeconds() };
  }

  /* Redoslijed: EXIF, ime datoteke, datum izmjene. Uz datum vraća i izvor. */
  function pickDate(exif, name, lastModified) {
    // Redoslijed: 1. snimanje (EXIF), 2. izmjena datoteke, 3. datum iz imena
    if (exif) return { date: exif, source: 'snimanje' };
    if (lastModified) return { date: dateFromMillis(lastModified), source: 'izmjena' };
    var fromName = dateFromName(name);
    if (fromName) return { date: fromName, source: 'ime' };
    return { date: null, source: 'nepoznato' };
  }

  function cleanBase(name) {
    var i = name.lastIndexOf('.');
    var base = i > 0 ? name.slice(0, i) : name;
    base = base.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
    if (!base) base = 'datoteka';
    return base.length > 60 ? base.slice(0, 60) : base;
  }

  function dayString(d) { return d.y + '-' + pad(d.m) + '-' + pad(d.d); }

  /* Ciljni put za jednu datoteku (samo prijedlog, nikad izvršenje). */
  function targetPath(entry) {
    var ext = extOf(entry.name);
    var extPart = ext ? '.' + ext : '';
    var base = cleanBase(entry.name);
    var d = entry.date;
    if (!d) return 'Bez datuma/' + base + extPart;
    var folder = d.y + '/' + d.y + '-' + pad(d.m);
    var hasTime = entry.dateSource === 'snimanje' || (entry.dateSource === 'ime' && (d.hh || d.mm || d.ss));
    var stamp = dayString(d) + (hasTime ? '_' + pad(d.hh) + pad(d.mm) + pad(d.ss) : '');
    // ako ime već sadrži datum (npr. IMG_20230326_104600), ne dupliciraj ga
    var tail = base
      .replace(/^(?:IMG|VID|PXL|MVIMG|PANO|MOV)[-_ ]*/i, '')
      .replace(/^(?:19|20)\d{2}[-_.]?\d{2}[-_.]?\d{2}(?:[-_. T]?\d{6})?[-_. ]*/, '')
      .replace(/^[-_. ]+/, '');
    var hadDate = tail !== base && dateFromName(base) !== null;
    if (!hadDate) tail = base;
    return folder + '/' + stamp + (tail ? '_' + tail : '') + extPart;
  }

  /* Grupira datoteke s istim sadržajem. Svaka datoteka mora imati .key (hash ili null). */
  function groupDuplicates(files) {
    var map = {};
    files.forEach(function (f) {
      if (!f.key) return;
      (map[f.key] = map[f.key] || []).push(f);
    });
    var groups = [];
    Object.keys(map).forEach(function (k) {
      var arr = map[k];
      if (arr.length < 2) return;
      arr.sort(function (a, b) { return a.path.length - b.path.length || (a.path < b.path ? -1 : 1); });
      groups.push({ key: k, keep: arr[0], extras: arr.slice(1), size: arr[0].size, approx: !!arr[0].approx });
    });
    groups.sort(function (a, b) { return b.size * b.extras.length - a.size * a.extras.length; });
    return groups;
  }

  /* Plan: za svaku jedinstvenu datoteku prijedlog novog puta; duplikati se označe i ne kopiraju. */
  function buildPlan(files, groups) {
    var dupOf = {};
    groups.forEach(function (g) {
      g.extras.forEach(function (x) { dupOf[x.path] = g.keep.path; });
    });
    var used = {};
    var rows = [];
    files.slice().sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; }).forEach(function (f) {
      if (dupOf[f.path]) {
        rows.push({ from: f.path, to: '', action: 'duplikat', note: 'isto kao ' + dupOf[f.path], size: f.size, kind: f.kind });
        return;
      }
      var to = targetPath(f);
      var lower = to.toLowerCase();
      if (used[lower]) {
        var i = to.lastIndexOf('.');
        var n = 2, cand;
        do {
          cand = (i > to.lastIndexOf('/') ? to.slice(0, i) : to) + '_' + n + (i > to.lastIndexOf('/') ? to.slice(i) : '');
          n++;
        } while (used[cand.toLowerCase()]);
        to = cand;
        lower = to.toLowerCase();
      }
      used[lower] = true;
      rows.push({ from: f.path, to: to, action: 'kopiraj', source: f.dateSource, note: f.dateSource === 'nepoznato' ? 'bez datuma' : 'datum: ' + f.dateSource, size: f.size, kind: f.kind });
    });
    return rows;
  }

  var THUMB_OK = ['jpg', 'jpeg', 'png', 'webp', 'gif'];

  function folderOf(path) {
    var i = path.indexOf('/');
    return i < 0 ? '' : path.slice(0, i);
  }

  /* Grupira datoteke po mapi prve razine. Datoteke u korijenu nose ime odabrane mape (rootName). */
  function groupByFolder(files, rootName) {
    var map = {};
    files.forEach(function (f) {
      var key = folderOf(f.path);
      var g = map[key] = map[key] || { key: key, name: key || rootName || '(glavna mapa)', count: 0, size: 0, kinds: { foto: 0, video: 0, dokument: 0, ostalo: 0 }, thumb: null };
      g.count++;
      g.size += f.size;
      g.kinds[f.kind]++;
      if (!g.thumb && f.kind === 'foto' && THUMB_OK.indexOf(extOf(f.name)) >= 0) g.thumb = f;
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.count - a.count || (a.name < b.name ? -1 : 1); });
  }

  function csvEscape(s) {
    s = String(s == null ? '' : s);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function planToCsv(rows) {
    var head = ['Akcija', 'Izvor', 'Prijedlog novog puta', 'Napomena', 'Veličina (bajtova)', 'Vrsta'];
    var lines = [head.join(';')];
    rows.forEach(function (r) {
      lines.push([r.action, r.from, r.to, r.note, r.size, r.kind].map(csvEscape).join(';'));
    });
    return '\ufeff' + lines.join('\r\n');
  }

  function humanSize(n) {
    var u = ['B', 'KB', 'MB', 'GB', 'TB'], i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(n < 10 ? 2 : 1)).toString().replace('.', ',') + ' ' + u[i];
  }

  var api = {
    extOf: extOf, classify: classify, isIgnored: isIgnored, parseExifDate: parseExifDate,
    dateFromName: dateFromName, pickDate: pickDate, targetPath: targetPath,
    folderOf: folderOf, groupByFolder: groupByFolder,
    groupDuplicates: groupDuplicates, buildPlan: buildPlan, planToCsv: planToCsv, humanSize: humanSize
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Spomenar = api;
})(typeof self !== 'undefined' ? self : this);
