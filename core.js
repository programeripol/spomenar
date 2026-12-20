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

  /* PNG: eXIf chunk (TIFF) ili tEXt "Creation Time". Prima ArrayBuffer s početka datoteke. */
  function parsePngDate(buf) {
    try {
      var v = new DataView(buf);
      if (v.byteLength < 16 || v.getUint32(0) !== 0x89504E47) return null;
      var off = 8;
      while (off + 12 <= v.byteLength) {
        var len = v.getUint32(off), type = v.getUint32(off + 4);
        var body = off + 8;
        if (type === 0x65584966 && body + len <= v.byteLength) { // eXIf
          var r = readTiff(v, body, body + len);
          if (r) return r;
        }
        if (type === 0x74455874 && body + len <= v.byteLength) { // tEXt
          var s = '';
          for (var i = 0; i < len; i++) s += String.fromCharCode(v.getUint8(body + i));
          var m = /^Creation Time\0.*?(\d{4})[-:](\d{2})[-:](\d{2})/.exec(s);
          if (m && validDate(+m[1], +m[2], +m[3])) return { y: +m[1], m: +m[2], d: +m[3], hh: 0, mm: 0, ss: 0 };
        }
        if (type === 0x49444154) break; // IDAT: dalje nema metapodataka
        off = body + len + 4;
      }
    } catch (e) { /* nema datuma */ }
    return null;
  }

  /* MP4/MOV: prima sadržaj 'moov' kutije, čita mvhd creation_time (sekunde od 1.1.1904. UTC). */
  function parseMoovDate(buf) {
    try {
      var v = new DataView(buf);
      for (var o = 0; o + 8 <= v.byteLength;) {
        var size = v.getUint32(o), type = v.getUint32(o + 4);
        if (type === 0x6D766864) { // mvhd
          var ver = v.getUint8(o + 8), secs;
          if (ver === 1) secs = v.getUint32(o + 12) * 4294967296 + v.getUint32(o + 16);
          else secs = v.getUint32(o + 12);
          if (!secs) return null;
          var ms = (secs - 2082844800) * 1000; // 1904 -> 1970
          if (ms < Date.UTC(1990, 0, 1) || ms > Date.now() + 864e5) return null;
          return dateFromMillis(ms);
        }
        if (size < 8) return null;
        o += size;
      }
    } catch (e) { /* nema datuma */ }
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
    // Redoslijed: 1. snimanje (EXIF), 2. datum iz imena koje je dala kamera, 3. izmjena datoteke (nije datum snimanja)
    if (exif) return { date: exif, source: 'snimanje' };
    var fromName = dateFromName(name);
    if (fromName) return { date: fromName, source: 'ime' };
    if (lastModified) return { date: dateFromMillis(lastModified), source: 'izmjena' };
    return { date: null, source: 'nepoznato' };
  }

  function cleanBase(name) {
    var i = name.lastIndexOf('.');
    var base = i > 0 ? name.slice(0, i) : name;
    base = base.normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
    if (!base) base = 'datoteka';
    return base.length > 60 ? base.slice(0, 60) : base;
  }

  /* Datum kao dd-mm-gggg, npr. 28-10-2022. */
  function dateStamp(d) { return pad(d.d) + '-' + pad(d.m) + '-' + d.y; }

  var KIND_LABEL = { foto: 'Foto', video: 'Video', dokument: 'Dokument', ostalo: 'Datoteka' };

  /* Novo ime datoteke: staro ime + datum (dd-mm-gggg), bez vremena. Mapa se ne mijenja. */
  function newName(entry) {
    var ext = extOf(entry.name);
    var extPart = ext ? '.' + ext : '';
    var base = cleanBase(entry.name);
    var d = entry.date;
    if (!d) return base + extPart;
    var stamp = dateStamp(d);
    // ako ime već sadrži datum na početku (npr. IMG_20230326_104600), ne dupliciraj ga
    var tail = base
      .replace(/^(?:IMG|VID|PXL|MVIMG|PANO|MOV)[-_ ]*/i, '')
      .replace(/^(?:19|20)\d{2}[-_.]?\d{2}[-_.]?\d{2}(?:[-_. T]?\d{6})?[-_. ]*/, '')
      .replace(/^[-_. ]+/, '');
    var hadDate = tail !== base && dateFromName(base) !== null;
    if (!hadDate) tail = base;
    if (!tail) tail = KIND_LABEL[entry.kind] || 'Datoteka';
    // već preimenovano: ime završava istim datumom
    if (tail.slice(-(stamp.length + 1)) === '_' + stamp) return tail + extPart;
    return tail + '_' + stamp + extPart;
  }

  function dirOf(path) {
    var i = (path || '').lastIndexOf('/');
    return i < 0 ? '' : path.slice(0, i + 1);
  }

  /* Ciljni put: ista mapa, novo ime (samo prijedlog, nikad izvršenje). */
  function targetPath(entry) { return dirOf(entry.path) + newName(entry); }

  /* Grupira datoteke s istim sadržajem. Svaka datoteka mora imati .key (hash ili null). */
  function groupDuplicates(files, mainKey) {
    var map = {};
    files.forEach(function (f) {
      if (!f.key) return;
      (map[f.key] = map[f.key] || []).push(f);
    });
    var groups = [];
    Object.keys(map).forEach(function (k) {
      var arr = map[k];
      if (arr.length < 2) return;
      arr.sort(function (a, b) {
        if (mainKey) { var ma = folderOf(a.path) === mainKey ? 0 : 1, mb = folderOf(b.path) === mainKey ? 0 : 1; if (ma !== mb) return ma - mb; }
        return a.path.length - b.path.length || (a.path < b.path ? -1 : 1);
      });
      groups.push({ key: k, keep: arr[0], extras: arr.slice(1), size: arr[0].size, approx: !!arr[0].approx });
    });
    groups.sort(function (a, b) { return b.size * b.extras.length - a.size * a.extras.length; });
    return groups;
  }

  /* Datum snimanja je poznat: pročitan iz podataka kamere ili iz imena koje je dala kamera. Datum izmjene to nije. */
  function knownCaptureDate(f) { return !!f.date && (f.dateSource === 'snimanje' || f.dateSource === 'ime'); }

  /* Plan: za svaku jedinstvenu datoteku prijedlog novog imena u istoj mapi; duplikati se označe i ne diraju. */
  /* Ime mape u kojoj je datoteka (zadnji segment puta; za datoteke u korijenu ime odabrane mape). */
  function parentName(path, rootName) {
    var parts = path.split('/');
    var n = parts.length > 1 ? parts[parts.length - 2] : (rootName || '');
    return String(n).replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '_').replace(/^[_.]+|[_.]+$/g, '');
  }

  /* Ime od samih brojeva (npr. 10.png): prijedlog je ime mape + broj (+ datum snimanja ako se zna). */
  function numericTarget(f, rootName) {
    var ext = extOf(f.name);
    var base = cleanBase(f.name);
    if (!/^\d{1,6}$/.test(base)) return null;
    var folder = parentName(f.path, rootName);
    if (!folder) return null;
    var name = folder + '_' + base;
    if (knownCaptureDate(f)) name += '_' + dateStamp(f.date);
    return dirOf(f.path) + name + (ext ? '.' + ext : '');
  }

  function buildPlan(files, groups, rootName) {
    var dupOf = {};
    groups.forEach(function (g) {
      g.extras.forEach(function (x) { dupOf[x.path] = g.keep.path; });
    });
    var used = {};
    files.forEach(function (f) { used[f.path.toLowerCase()] = true; });
    var rows = [];
    files.slice().sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; }).forEach(function (f) {
      if (dupOf[f.path]) {
        rows.push({ from: f.path, to: '', action: 'duplikat', note: 'isto kao ' + dupOf[f.path], size: f.size, kind: f.kind });
        return;
      }
      var numTo = numericTarget(f, rootName);
      if (!numTo && !knownCaptureDate(f)) {
        rows.push({ from: f.path, to: '', action: 'ostaje', note: 'nema datuma snimanja, ne diram', size: f.size, kind: f.kind });
        return;
      }
      var to = numTo || targetPath(f);
      if (to === f.path) {
        rows.push({ from: f.path, to: to, action: 'ostaje', note: 'ime već ima datum', size: f.size, kind: f.kind });
        return;
      }
      if (used[to.toLowerCase()]) {
        var cut = to.lastIndexOf('.');
        var hasExt = cut > to.lastIndexOf('/');
        var n = 2, cand;
        do {
          cand = (hasExt ? to.slice(0, cut) : to) + '_' + n + (hasExt ? to.slice(cut) : '');
          n++;
        } while (used[cand.toLowerCase()]);
        to = cand;
      }
      used[to.toLowerCase()] = true;
      rows.push({ from: f.path, to: to, action: 'preimenuj', source: knownCaptureDate(f) ? f.dateSource : 'mapa', note: numTo ? (knownCaptureDate(f) ? 'ime mape + broj + datum' : 'ime mape + broj') : 'datum: ' + f.dateSource, size: f.size, kind: f.kind });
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
    extOf: extOf, classify: classify, isIgnored: isIgnored, parseExifDate: parseExifDate, parsePngDate: parsePngDate, parseMoovDate: parseMoovDate,
    dateFromName: dateFromName, pickDate: pickDate, targetPath: targetPath, newName: newName, knownCaptureDate: knownCaptureDate,
    folderOf: folderOf, groupByFolder: groupByFolder,
    groupDuplicates: groupDuplicates, buildPlan: buildPlan, planToCsv: planToCsv, humanSize: humanSize
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Spomenar = api;
})(typeof self !== 'undefined' ? self : this);
