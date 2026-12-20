// Pokretanje: node tests/core.test.js [mapa-s-primjerima-jpg]
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const S = require('../core.js');

let passed = 0;
function t(name, fn) { fn(); passed++; console.log('ok  ' + name); }
function ab(file) { const b = fs.readFileSync(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }

const samples = process.argv[2];
if (samples) {
  t('EXIF DateTimeOriginal ima prednost', () => {
    assert.deepStrictEqual(S.parseExifDate(ab(path.join(samples, 'with_exif.jpg'))), { y: 2021, m: 7, d: 15, hh: 18, mm: 30, ss: 5 });
  });
  t('EXIF samo IFD0 datum (rezervno)', () => {
    assert.deepStrictEqual(S.parseExifDate(ab(path.join(samples, 'only_ifd0.jpg'))), { y: 2019, m: 12, d: 31, hh: 23, mm: 59, ss: 58 });
  });
  t('bez EXIF-a vraća null', () => {
    assert.strictEqual(S.parseExifDate(ab(path.join(samples, 'no_exif.jpg'))), null);
  });
}
t('oštećen/prazan buffer ne ruši', () => {
  assert.strictEqual(S.parseExifDate(new ArrayBuffer(0)), null);
  assert.strictEqual(S.parseExifDate(new Uint8Array([0xFF, 0xD8, 0xFF, 0xE1, 0x00, 0x02]).buffer), null);
  assert.strictEqual(S.parseExifDate(new Uint8Array([1, 2, 3, 4, 5]).buffer), null);
});

t('datum iz imena', () => {
  assert.deepStrictEqual(S.dateFromName('IMG_20230326_104600.jpg'), { y: 2023, m: 3, d: 26, hh: 10, mm: 46, ss: 0 });
  assert.deepStrictEqual(S.dateFromName('2023-03-26 izlet.jpg'), { y: 2023, m: 3, d: 26, hh: 0, mm: 0, ss: 0 });
  assert.strictEqual(S.dateFromName('Tori_i_Nara_32.jpg'), null);
  assert.strictEqual(S.dateFromName('20231345.jpg'), null);
  assert.strictEqual(S.dateFromName('scan_12345678901.jpg'), null);
});

t('redoslijed izvora datuma', () => {
  const ex = { y: 2020, m: 1, d: 2, hh: 3, mm: 4, ss: 5 };
  assert.strictEqual(S.pickDate(ex, 'IMG_20230326.jpg', 0).source, 'snimanje');
  assert.strictEqual(S.pickDate(null, 'IMG_20230326.jpg', 0).source, 'ime');
  assert.strictEqual(S.pickDate(null, 'x.jpg', Date.UTC(2022, 5, 5, 12)).source, 'izmjena');
  assert.strictEqual(S.pickDate(null, 'IMG_20230326.jpg', Date.UTC(2022, 5, 5, 12)).source, 'ime'); // datum iz imena ima prednost pred izmjenom
  assert.strictEqual(S.pickDate(null, 'x.jpg', 0).source, 'nepoznato');
});

t('klasifikacija', () => {
  assert.strictEqual(S.classify('a.JPG'), 'foto');
  assert.strictEqual(S.classify('a.MP4'), 'video');
  assert.strictEqual(S.classify('a.pdf'), 'dokument');
  assert.strictEqual(S.classify('a.xyz'), 'ostalo');
  assert.strictEqual(S.classify('bezekstenzije'), 'ostalo');
  assert.ok(S.isIgnored('Thumbs.db'));
});

t('novo ime: staro ime + datum ddmmgggg, bez vremena, ista mapa', () => {
  const d = { y: 2022, m: 10, d: 28, hh: 19, mm: 37, ss: 38 };
  assert.strictEqual(S.newName({ name: 'Dora_i_Nara_02.jpg', date: d, dateSource: 'snimanje' }), 'Dora_i_Nara_02_28-10-2022.jpg');
  assert.strictEqual(S.targetPath({ path: 'Nara/Dora_i_Nara_02.jpg', name: 'Dora_i_Nara_02.jpg', date: d, dateSource: 'snimanje' }), 'Nara/Dora_i_Nara_02_28-10-2022.jpg');
  assert.strictEqual(S.targetPath({ path: 'a.pdf', name: 'a.pdf', date: null, dateSource: 'nepoznato' }), 'a.pdf');
  assert.strictEqual(S.newName({ name: 'x.mp4', date: { y: 2024, m: 2, d: 6, hh: 0, mm: 0, ss: 0 }, dateSource: 'izmjena' }), 'x_06-02-2024.mp4');
});

t('ime koje već počinje datumom se ne duplicira, a preimenovano ostaje isto', () => {
  const d = { y: 2023, m: 3, d: 26, hh: 10, mm: 46, ss: 0 };
  assert.strictEqual(S.newName({ name: 'IMG_20230326_104600.jpg', kind: 'foto', date: d, dateSource: 'ime' }), 'Foto_26-03-2023.jpg');
  assert.strictEqual(S.newName({ name: '2023-03-26 izlet na more.jpg', date: d, dateSource: 'ime' }), 'izlet na more_26-03-2023.jpg');
  assert.strictEqual(S.newName({ name: 'Tori_32_26-03-2023.jpg', date: d, dateSource: 'snimanje' }), 'Tori_32_26-03-2023.jpg'); // već ima isti datum
});

t('opasni znakovi u imenu se čiste', () => {
  const p = S.targetPath({ path: 'm/a:b*c?.jpg', name: 'a:b*c?.jpg', date: { y: 2020, m: 1, d: 1, hh: 0, mm: 0, ss: 0 }, dateSource: 'izmjena' });
  assert.ok(!/[:*?]/.test(p.split('/').pop()));
});

t('duplikati: ostaje kopija s najkraćim putem', () => {
  const files = [
    { path: 'b/dugi/put/a.jpg', size: 10, key: 'k1' },
    { path: 'a.jpg', size: 10, key: 'k1' },
    { path: 'c.jpg', size: 10, key: null },
    { path: 'd.jpg', size: 10, key: 'k2' }
  ];
  const g = S.groupDuplicates(files);
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].keep.path, 'a.jpg');
  assert.strictEqual(g[0].extras.length, 1);
});

t('plan: duplikat se ne dira, sudar imena dobiva sufiks, ostaje u istoj mapi', () => {
  const d = { y: 2022, m: 5, d: 5, hh: 1, mm: 2, ss: 3 };
  const files = [
    { path: 'x/a.jpg', name: 'a.jpg', size: 5, kind: 'foto', date: d, dateSource: 'snimanje', key: 'k' },
    { path: 'x/copy/a.jpg', name: 'a.jpg', size: 5, kind: 'foto', date: d, dateSource: 'snimanje', key: 'k' },
    { path: 'z/a.jpg', name: 'a.jpg', size: 7, kind: 'foto', date: d, dateSource: 'snimanje', key: null },
    { path: 'z/a_05-05-2022.jpg', name: 'a_05-05-2022.jpg', size: 9, kind: 'foto', date: d, dateSource: 'snimanje', key: null },
    { path: 'z/b.pdf', name: 'b.pdf', size: 9, kind: 'dokument', date: null, dateSource: 'nepoznato', key: null },
    { path: 'z/c.mp4', name: 'c.mp4', size: 11, kind: 'video', date: d, dateSource: 'izmjena', key: null }
  ];
  const plan = S.buildPlan(files, S.groupDuplicates(files));
  assert.strictEqual(plan.length, 6);
  assert.strictEqual(plan.filter(r => r.action === 'duplikat').length, 1);
  const byFrom = Object.fromEntries(plan.map(r => [r.from, r]));
  assert.strictEqual(byFrom['x/a.jpg'].to, 'x/a_05-05-2022.jpg');
  assert.strictEqual(byFrom['z/a.jpg'].to, 'z/a_05-05-2022_2.jpg'); // sudar s postojećom datotekom u istoj mapi
  assert.strictEqual(byFrom['z/a_05-05-2022.jpg'].action, 'ostaje');
  assert.strictEqual(byFrom['z/b.pdf'].action, 'ostaje');
  assert.strictEqual(byFrom['z/c.mp4'].action, 'ostaje'); // samo datum izmjene: ne predlažem preimenovanje
  assert.strictEqual(byFrom['z/c.mp4'].to, '');
  const targets = plan.filter(r => r.to).map(r => r.to.toLowerCase());
  assert.strictEqual(new Set(targets).size, targets.length);
  assert.ok(plan.every(r => ['preimenuj', 'ostaje', 'duplikat'].includes(r.action)));
  assert.ok(plan.every(r => !r.to || r.to.slice(0, r.to.lastIndexOf('/')) === r.from.slice(0, r.from.lastIndexOf('/')))); // mapa se ne mijenja
});

t('grupiranje po mapi prve razine', () => {
  const files = [
    { path: 'a.jpg', name: 'a.jpg', size: 1, kind: 'foto' },
    { path: 'Ljeto/b.heic', name: 'b.heic', size: 2, kind: 'foto' },
    { path: 'Ljeto/pod/c.jpg', name: 'c.jpg', size: 3, kind: 'foto' },
    { path: 'Ljeto/d.pdf', name: 'd.pdf', size: 4, kind: 'dokument' },
    { path: 'Papiri/e.pdf', name: 'e.pdf', size: 5, kind: 'dokument' }
  ];
  const g = S.groupByFolder(files);
  assert.strictEqual(g[0].name, 'Ljeto');
  assert.strictEqual(g[0].count, 3);
  assert.strictEqual(g[0].size, 9);
  assert.strictEqual(g[0].kinds.foto, 2);
  assert.strictEqual(g[0].thumb.name, 'c.jpg'); // heic se ne koristi kao sličica
  assert.ok(g.some(x => x.name === '(glavna mapa)' && x.count === 1));
  assert.ok(S.groupByFolder(files, 'Moje fotke').some(x => x.name === 'Moje fotke' && x.count === 1)); // korijen nosi ime odabrane mape
  assert.strictEqual(S.folderOf('x/y/z.jpg'), 'x');
  assert.strictEqual(S.folderOf('z.jpg'), '');
});

t('CSV: zaglavlje, navodnici i BOM', () => {
  const csv = S.planToCsv([{ action: 'preimenuj', from: 'a;b.jpg', to: 'x', note: 'n "q"', size: 1, kind: 'foto' }]);
  assert.ok(csv.charCodeAt(0) === 0xFEFF);
  assert.ok(csv.includes('"a;b.jpg"'));
  assert.ok(csv.includes('"n ""q"""'));
});

t('humanSize', () => {
  assert.strictEqual(S.humanSize(0), '0 B');
  assert.strictEqual(S.humanSize(1536), '1,50 KB');
  assert.strictEqual(S.humanSize(4005056731), '3,73 GB');
});

t('PNG tEXt Creation Time i eXIf', () => {
  const sig = Buffer.from([0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]);
  const chunk = (type, body) => { const l = Buffer.alloc(4); l.writeUInt32BE(body.length); return Buffer.concat([l, Buffer.from(type), body, Buffer.alloc(4)]); };
  const txt = chunk('tEXt', Buffer.from('Creation Time\0' + '2021-08-14T10:00:00'));
  const png = Buffer.concat([sig, chunk('IHDR', Buffer.alloc(13)), txt, chunk('IDAT', Buffer.alloc(4))]);
  const ab2 = png.buffer.slice(png.byteOffset, png.byteOffset + png.length);
  const r = S.parsePngDate(ab2);
  assert.deepStrictEqual([r.y, r.m, r.d], [2021, 8, 14]);
  const plain = Buffer.concat([sig, chunk('IHDR', Buffer.alloc(13)), chunk('IDAT', Buffer.alloc(4))]);
  assert.strictEqual(S.parsePngDate(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.length)), null);
});

t('MP4/MOV mvhd datum', () => {
  const box = (type, body) => { const h = Buffer.alloc(8); h.writeUInt32BE(body.length + 8); h.write(type, 4); return Buffer.concat([h, body]); };
  const mk = (unix) => { const b = Buffer.alloc(100); b.writeUInt32BE(unix + 2082844800, 4); return box('mvhd', b); };
  const toAb = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const unix = Date.UTC(2022, 9, 28, 12, 0, 0) / 1000;
  const r = S.parseMoovDate(toAb(Buffer.concat([box('free', Buffer.alloc(8)), mk(unix)])));
  assert.deepStrictEqual([r.y, r.m, r.d], [2022, 10, 28]);
  assert.strictEqual(S.parseMoovDate(toAb(mk(-2082844800))), null); // 0 = nepoznato
});

t('Ime od samih brojeva: ime mape + broj (+ datum ako se zna)', () => {
  const mk = (path, d, src) => ({ path, name: path.split('/').pop(), kind: 'foto', size: 1, date: d, dateSource: src || 'izmjena', key: null });
  const files = [
    mk('Nara/10.png', { y: 2024, m: 5, d: 3, hh: 0, mm: 0, ss: 0 }, 'izmjena'),
    mk('Nara/11.png', { y: 2022, m: 10, d: 28, hh: 1, mm: 2, ss: 3 }, 'snimanje'),
    mk('Nara/slika.png', { y: 2024, m: 5, d: 3, hh: 0, mm: 0, ss: 0 }, 'izmjena'),
    mk('7.png', null)
  ];
  const rows = S.buildPlan(files, [], 'Album Tori');
  const by = {}; rows.forEach(r => by[r.from] = r);
  assert.strictEqual(by['Nara/10.png'].to, 'Nara/Nara_10.png');
  assert.strictEqual(by['Nara/11.png'].to, 'Nara/Nara_11_28-10-2022.png');
  assert.strictEqual(by['Nara/slika.png'].action, 'ostaje');
  assert.strictEqual(by['7.png'].to, 'Album_Tori_7.png');
});

console.log('\n' + passed + ' testova prošlo');
